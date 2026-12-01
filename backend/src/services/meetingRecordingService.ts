import type { Knex } from 'knex';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError } from '../errors';
import type { FileService } from './fileService';

export const chunkBytes = 256 * 1024;
export const maxAudioBytes = 30 * 60 * 16000 * 2;
const meetings = 'meeting_recordings';
const chunks = 'meeting_audio_chunks';

export async function ensureMeetingSchema(db: Knex) {
  await db.raw(`CREATE TABLE IF NOT EXISTS meeting_recordings (
    id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, language text NOT NULL,
    state text NOT NULL DEFAULT 'uploading', bytes integer, "audioId" integer UNIQUE REFERENCES files(id) ON DELETE CASCADE,
    "transcriptId" integer REFERENCES files(id) ON DELETE SET NULL, draft jsonb, lease uuid,
    touched timestamptz NOT NULL DEFAULT now(), created timestamptz NOT NULL DEFAULT now()
  )`);
  await db.raw(`CREATE TABLE IF NOT EXISTS meeting_audio_chunks (
    meeting uuid NOT NULL REFERENCES meeting_recordings(id) ON DELETE CASCADE, seq integer NOT NULL,
    data bytea NOT NULL, PRIMARY KEY (meeting, seq)
  )`);
  await db.raw('CREATE INDEX IF NOT EXISTS meeting_recordings_jobs ON meeting_recordings(state, touched)');
}

function wavHeader(size: number) {
  const b = Buffer.alloc(44);
  b.write('RIFF');
  b.writeUInt32LE(size + 36, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(size, 40);
  return b;
}

type Meeting = {
  id: string;
  workspaceId: string;
  owner: string;
  state: string;
  language: string;
  bytes: number;
  audioId: number | null;
  transcriptId: number | null;
  created: Date;
  draft: { start: number; text: string }[] | null;
};
export class MeetingRecordingService {
  constructor(
    private db: Knex,
    private files: FileService,
  ) {}

  async start(id: string, workspaceId: string, owner: string, language: string) {
    await this.db(meetings).insert({ id, workspaceId, owner, language }).onConflict('id').ignore();
    const m = await this.get(id, workspaceId, owner);
    if (m.state !== 'uploading' || m.language !== language)
      throw new ConflictError('This recording has already started.');
  }

  async get(id: string, workspaceId: string, owner?: string, tx = this.db): Promise<Meeting> {
    const query = tx(meetings).where({ id, workspaceId });
    if (owner) query.where({ owner });
    if (tx !== this.db) query.forUpdate();
    const row = await query.first();
    if (!row) throw new NotFoundError('Recording not found.');
    return row;
  }

  async getVisible(id: string, workspaceId: string) {
    const m = await this.get(id, workspaceId);
    if (
      !m.audioId ||
      !(await this.db('files').where({ id: m.audioId, workspaceId }).whereNull('deletedAt').first('id'))
    ) {
      throw new NotFoundError('Recording not found.');
    }
    return m;
  }

  async append(id: string, workspaceId: string, owner: string, seq: number, data: Buffer) {
    await this.db.transaction(async (tx) => {
      const m = await this.get(id, workspaceId, owner, tx);
      if (m.state !== 'uploading') throw new ConflictError('Recording is closed.');
      const previous = await tx(chunks).where({ meeting: id, seq }).first('data');
      if (previous && !data.equals(previous.data))
        throw new ConflictError('Audio chunk differs from its original upload.');
      if (!previous) await tx(chunks).insert({ meeting: id, seq, data });
      await tx(meetings).where({ id }).update({ touched: tx.fn.now() });
    });
  }

  async complete(id: string, workspaceId: string, owner: string, bytes: number) {
    await this.db.transaction(async (tx) => {
      const m = await this.get(id, workspaceId, owner, tx);
      if (m.state !== 'uploading') {
        if (m.bytes !== bytes) throw new ConflictError('Recording size changed.');
        return;
      }
      const parts = await tx(chunks)
        .where({ meeting: id })
        .orderBy('seq')
        .select('seq', tx.raw('octet_length(data) as size'));
      if (
        parts.length !== Math.ceil(bytes / chunkBytes) ||
        parts.some((p, i) => p.seq !== i || p.size !== Math.min(chunkBytes, bytes - i * chunkBytes))
      ) {
        throw new ConflictError('Some audio is still uploading.');
      }
      await tx(meetings).where({ id }).update({ bytes, state: 'sealed', touched: tx.fn.now() });
    });
    return this.storeAudio(await this.get(id, workspaceId, owner));
  }

  private async storeAudio(m: Meeting) {
    const prior = () =>
      this.db('files')
        .where({ workspaceId: m.workspaceId, sourceProvider: 'meeting', sourceExternalId: m.id })
        .first();
    let file = await prior();
    if (!file) {
      const parts = await this.db(chunks).where({ meeting: m.id }).orderBy('seq').select('data');
      const audio = Buffer.concat([wavHeader(m.bytes), ...parts.map((p) => p.data)]);
      try {
        if (audio.length !== m.bytes + 44) throw new Error('Incomplete audio.');
        const name = `Meeting ${new Date(m.created).toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')} ${m.id.slice(0, 8)}.wav`;
        file = await this.files.createFile(m.workspaceId, name, audio, 'audio/wav', m.owner, {
          sourceProvider: 'meeting',
          sourceExternalId: m.id,
          operationId: 'meeting:' + m.id,
        });
      } catch (error) {
        file = await prior();
        if (!file) throw error;
      }
    }
    if (file.deletedAt) throw new NotFoundError('Recording has been deleted.');
    await this.db.transaction(async (tx) => {
      await tx(meetings)
        .where({ id: m.id, state: 'sealed' })
        .update({ state: 'queued', audioId: file.id, touched: tx.fn.now() });
      await tx(chunks).where({ meeting: m.id }).delete();
    });
    return file;
  }

  async discard(id: string, workspaceId: string, owner: string) {
    await this.db(meetings).where({ id, workspaceId, owner, state: 'uploading' }).delete();
  }

  async retry(id: string, workspaceId: string) {
    await this.db(meetings)
      .where({ id, workspaceId, state: 'failed' })
      .update({ state: 'queued', touched: this.db.fn.now() });
  }

  async save(id: string, workspaceId: string, actor: string, text: string) {
    const m = await this.getVisible(id, workspaceId);
    if (m.state !== 'ready') throw new ConflictError('The transcript is not ready.');
    const operationId = `meeting-transcript:${id}`;
    const bytes = Buffer.from(text);
    const existingSave = async () => {
      const version = await this.db('file_versions').where({ workspaceId, operationId }).first();
      if (!version) return;
      const file = await this.db('files')
        .where({ workspaceId, id: version.fileId })
        .whereNull('deletedAt')
        .first();
      if (!file) throw new ConflictError('Restore the saved transcript from the workspace trash.');
      if (version.sha256 !== createHash('sha256').update(bytes).digest('hex')) {
        throw new ConflictError('Another edit has already been saved. Open the saved transcript to edit it.');
      }
      return file;
    };

    let file = await existingSave();
    if (!file) {
      const audio = await this.db('file_versions')
        .where({ workspaceId, fileId: m.audioId, version: 1 })
        .first('name');
      const name = await this.files.resolveUniqueRelativePath(
        workspaceId,
        audio.name.replace(/\.wav$/i, '') + '.md',
        actor,
      );
      try {
        file = await this.files.createFile(workspaceId, name, bytes, 'text/markdown', actor, { operationId });
      } catch (error) {
        file = await existingSave();
        if (!file) throw error;
      }
    }
    await this.db(meetings).where({ id, workspaceId }).update({ transcriptId: file.id });
    return file;
  }

  async processNext() {
    // Clean up disconnected clients' unfinished uploads. Sealed audio survives a backend restart.
    await this.db(meetings)
      .where({ state: 'uploading' })
      .where('touched', '<', this.db.raw("now() - interval '24 hours'"))
      .delete();
    const sealed = await this.db(meetings)
      .where({ state: 'sealed' })
      .where('touched', '<', this.db.raw("now() - interval '1 minute'"))
      .orderBy('touched')
      .first();
    if (sealed) {
      await this.db(meetings).where({ id: sealed.id, state: 'sealed' }).update({ touched: this.db.fn.now() });
      await this.storeAudio(sealed);
    }
    const lease = randomUUID();
    const job: Meeting | undefined = await this.db.transaction(async (tx) => {
      const row = await tx(meetings)
        .where({ state: 'queued' })
        .orWhere((q) =>
          q.where({ state: 'running' }).where('touched', '<', tx.raw("now() - interval '2 minutes'")),
        )
        .orderBy('created')
        .forUpdate()
        .skipLocked()
        .first();
      if (!row) return;
      await tx(meetings).where({ id: row.id }).update({ state: 'running', lease, touched: tx.fn.now() });
      return row;
    });
    if (!job || !job.audioId) return;
    const owned = () => this.db(meetings).where({ id: job.id, lease, state: 'running' });
    const heartbeat = setInterval(() => {
      void owned()
        .update({ touched: this.db.fn.now() })
        .catch(() => {});
    }, 30000);
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), 'helpudoc-recording-'));
      const path = join(dir, 'audio.wav');
      const audio = await this.files.getFileDownloadStream(job.audioId, job.owner, 1);
      await pipeline(audio.stream, createWriteStream(path, { mode: 0o600 }));
      await promisify(execFile)(
        process.env.MEETING_WHISPER_CLI || '/opt/meeting-whisper/whisper-cli',
        [
          '-m',
          process.env.MEETING_WHISPER_MODEL || '/opt/meeting-whisper/base.bin',
          '-l',
          job.language,
          '-t',
          '2',
          '-oj',
          '-of',
          path,
          '-f',
          path,
        ],
        { timeout: 60 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 },
      );
      const output = JSON.parse(await readFile(path + '.json', 'utf8'));
      const draft = output.transcription
        .map((s: { offsets: { from: number }; text: string }) => ({
          start: s.offsets.from / 1000,
          text: s.text.trim(),
        }))
        .filter((s: { text: string }) => s.text);
      await owned().update({ state: 'ready', draft: JSON.stringify(draft), lease: null });
    } catch (error) {
      console.error(
        'Meeting transcription failed',
        job.id,
        (error as NodeJS.ErrnoException).code || 'processing error',
      );
      await owned().update({ state: 'failed', lease: null });
    } finally {
      clearInterval(heartbeat);
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }

  startWorker() {
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await this.processNext();
      } catch {
        console.error('Could not process the meeting recording queue.');
      } finally {
        busy = false;
      }
    }, 3000);
    timer.unref();
    return timer;
  }
}
