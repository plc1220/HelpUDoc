import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import express from 'express';
import { meetingRecordings } from '../src/api/meetingRecordings';
import { DatabaseService } from '../src/services/databaseService';
import { WorkspaceService } from '../src/services/workspaceService';
import { FileService } from '../src/services/fileService';
import { closeWorkspaceMirrorLockPools } from '../src/services/workspaceMirrorLock';
import { MeetingRecordingService, chunkBytes, maxAudioBytes } from '../src/services/meetingRecordingService';

// Requires an isolated database and object store. The worker claims jobs across workspaces.
test(
  'replayed chunks and finishes produce one playable WAV, even when transcription fails',
  {
    skip: process.env.RUN_MEETING_INTEGRATION !== '1',
  },
  async () => {
    const database = new DatabaseService();
    const db = database.getDb();
    const files = new FileService(database, new WorkspaceService(database));
    const meetings = new MeetingRecordingService(db, files);
    const workspace = randomUUID();
    const owner = randomUUID();
    const id = randomUUID();
    const first = Buffer.alloc(chunkBytes, 10);
    const tail = Buffer.from([30, 0, 40, 0]);
    const size = first.length + tail.length;
    const cli = process.env.MEETING_WHISPER_CLI;
    try {
      await database.initialize();
      await db('users').insert({ id: owner, externalId: owner, displayName: 'Meeting tester' });
      await db('workspaces').insert({
        id: workspace,
        slug: workspace,
        name: 'Meeting',
        ownerId: owner,
        visibility: 'private',
      });
      await db('workspace_members').insert({ workspaceId: workspace, userId: owner, role: 'owner' });
      await meetings.start(id, workspace, owner, 'auto');
      await assert.rejects(meetings.append(id, workspace, randomUUID(), 0, first), /not found/);
      await meetings.append(id, workspace, owner, 1, tail);
      await assert.rejects(meetings.complete(id, workspace, owner, size), /still uploading/);
      await Promise.all([
        meetings.append(id, workspace, owner, 0, first),
        meetings.append(id, workspace, owner, 0, first),
      ]);
      await assert.rejects(meetings.append(id, workspace, owner, 0, Buffer.alloc(chunkBytes)), /differs/);
      const [wav, replay] = await Promise.all([
        meetings.complete(id, workspace, owner, size),
        meetings.complete(id, workspace, owner, size),
      ]);
      assert.equal(replay.id, wav.id);
      assert.equal((await db('meeting_audio_chunks').where({ meeting: id })).length, 0);
      process.env.MEETING_WHISPER_CLI = '/missing-meeting-test-engine';
      await meetings.processNext();
      assert.equal((await meetings.getVisible(id, workspace)).state, 'failed');
      const bytes = await buffer((await files.getFileDownloadStream(wav.id, owner, 1)).stream);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.readUInt32LE(24), 16000);
      assert.equal(bytes.readUInt32LE(40), size);
      assert.deepEqual(bytes.subarray(44), Buffer.concat([first, tail]));
      await meetings.retry(id, workspace);
      assert.equal((await meetings.getVisible(id, workspace)).state, 'queued');
      // Model output enters the same review state regardless of the engine or language.
      await db('meeting_recordings').where({ id }).update({ state: 'ready', draft: '[]' });
      const text = '# Review\n\n[00:01] Edited by the reviewer.';
      const [doc, copy] = await Promise.all([
        meetings.save(id, workspace, owner, text),
        meetings.save(id, workspace, owner, text),
      ]);
      assert.equal(doc.id, copy.id);
      await assert.rejects(meetings.save(id, workspace, owner, text + ' Different.'), /already been saved/);
      assert.equal((await meetings.getVisible(id, workspace)).transcriptId, doc.id);
      assert.equal((await db('file_versions').where({ workspaceId: workspace })).length, 2);
    } finally {
      if (cli === undefined) delete process.env.MEETING_WHISPER_CLI;
      else process.env.MEETING_WHISPER_CLI = cli;
      await db('workspaces').where({ id: workspace }).delete();
      await db('users').where({ id: owner }).delete();
      await closeWorkspaceMirrorLockPools();
      await db.destroy();
    }
  },
);

test('the HTTP recorder enforces workspace access and retains every sample at the recording limit', {
  skip: process.env.RUN_MEETING_INTEGRATION !== '1',
}, async () => {
  const database = new DatabaseService();
  const db = database.getDb();
  const workspaces = new WorkspaceService(database);
  const files = new FileService(database, workspaces);
  const service = new MeetingRecordingService(db, files);
  const owner = randomUUID();
  const other = randomUUID();
  const workspace = randomUUID();
  const team = randomUUID();
  const id = randomUUID();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const userId = req.header('X-Test-User');
    if (userId) req.userContext = { userId, externalId: userId, displayName: 'Recorder test', isAdmin: false };
    next();
  });
  app.use('/workspaces/:workspaceId/recordings', meetingRecordings(service, workspaces));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/workspaces/';
  const route = base + workspace + '/recordings/' + id;
  const json = (value: object, actor = owner): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Test-User': actor },
    body: JSON.stringify(value),
  });
  const put = (seq: number, body: Buffer, actor = owner) =>
    fetch(route + '/chunks/' + seq, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'X-Test-User': actor },
      body: Uint8Array.from(body),
    });

  try {
    await database.initialize();
    await db('users').insert([owner, other].map(id => ({ id, externalId: id, displayName: 'Recorder test' })));
    for (const [id, visibility] of [[workspace, 'private'], [team, 'team']]) {
      await db('workspaces').insert({ id, slug: id, ownerId: owner, name: 'Recorder test', visibility });
    }
    assert.equal((await fetch(route)).status, 401);
    assert.equal((await fetch(route + '/start', json({ language: 'auto' }, other))).status, 403);
    assert.equal((await fetch(base + team + '/recordings/' + id + '/start', json({ language: 'auto' }))).status, 403);
    assert.equal((await fetch(route + '/start', json({ language: 'auto' }))).status, 204);
    assert.equal((await fetch(route, { headers: { 'X-Test-User': owner } })).status, 404);

    const frames = Buffer.alloc(chunkBytes, 0x21);
    const full = gzipSync(frames);
    const count = Math.ceil(maxAudioBytes / chunkBytes);
    assert.equal((await put(0, full, other)).status, 403);
    assert.equal((await put(count, full)).status, 400);
    assert.equal((await put(count - 1, full)).status, 400);
    assert.equal((await put(0, gzipSync(Buffer.alloc(chunkBytes + 2)))).status, 413);
    assert.equal((await fetch(route + '/finish', json({ bytes: maxAudioBytes + 2 }))).status, 400);

    const expected = createHash('sha256');
    for (let seq = 0; seq < count; seq++) {
      const part = frames.subarray(0, Math.min(chunkBytes, maxAudioBytes - seq * chunkBytes));
      part.writeUInt32LE(seq);
      expected.update(part);
      assert.equal((await put(seq, gzipSync(part))).status, 204);
    }
    const finish = await fetch(route + '/finish', json({ bytes: maxAudioBytes }));
    assert.equal(finish.status, 200);
    const file = await finish.json() as { id: number };
    assert.equal((await fetch(route, { headers: { 'X-Test-User': other } })).status, 403);
    const visible = await fetch(route, { headers: { 'X-Test-User': owner } });
    assert.equal(visible.status, 200);
    assert.equal((await visible.json()).state, 'queued');

    const download = await files.getFileDownloadStream(file.id, owner, 1);
    assert.equal(download.sizeBytes, maxAudioBytes + 44);
    const audio = createHash('sha256');
    let headerBytes = 44;
    for await (const chunk of download.stream) {
      const part = Buffer.from(chunk);
      const skip = Math.min(part.length, headerBytes);
      audio.update(part.subarray(skip));
      headerBytes -= skip;
    }
    assert.equal(audio.digest('hex'), expected.digest('hex'));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db('workspaces').whereIn('id', [workspace, team]).delete();
    await db('users').whereIn('id', [owner, other]).delete();
    await closeWorkspaceMirrorLockPools();
    await db.destroy();
  }
});
