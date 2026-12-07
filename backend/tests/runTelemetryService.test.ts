import assert from 'node:assert/strict';
import test from 'node:test';
import knex from 'knex';
import { createHash } from 'node:crypto';
import { capToolEventText } from '../src/lib/toolEventSummary';
import type { DatabaseService } from '../src/services/databaseService';
import type { ToolOutputAuditRecord } from '../src/services/toolOutputAudit';
import { normalizeToolEventJson, RunTelemetryService } from '../src/services/runTelemetryService';

test('normalizeToolEventJson parses stringified output file entries', () => {
  const normalized = normalizeToolEventJson({
    outputFiles: [
      '{"path":"docs/implementation_plan_v2.md","mimeType":"text/markdown"}' as unknown as Record<string, unknown>,
      { path: 'slides.pdf', mimeType: 'application/pdf', size: 42 },
      'not-json' as unknown as Record<string, unknown>,
    ],
    payload: {
      type: 'tool_end',
      outputFiles: '[{"path":"docs/implementation_plan_v2.md","mimeType":"text/markdown"}]',
    },
  });

  assert.deepEqual(normalized.outputFiles, [
    { path: 'docs/implementation_plan_v2.md', mimeType: 'text/markdown' },
    { path: 'slides.pdf', mimeType: 'application/pdf', size: 42 },
  ]);
  assert.deepEqual(normalized.payload, {
    type: 'tool_end',
    outputFiles: [
      { path: 'docs/implementation_plan_v2.md', mimeType: 'text/markdown' },
    ],
  });
});


test('Postgres retains full tool outputs until one guarded update links a verified archive object', async () => {
  const db = knex({ client: 'pg' });
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const connection = {
    query(query: { text: string; values: unknown[] }, callback: (error: null, result: { command: string; rowCount: number }) => void) {
      queries.push(query);
      callback(null, { command: query.text.startsWith('insert') ? 'INSERT' : 'UPDATE', rowCount: 1 });
    },
  };
  db.client.acquireConnection = async () => connection;
  db.client.releaseConnection = async () => {};
  const service = new RunTelemetryService({ getDb: () => db } as DatabaseService);
  const content = 'retained output '.repeat(200);
  const record: ToolOutputAuditRecord = {
    runId: 'run-1', workspaceId: 'ws-1', eventIndex: 4, toolName: 'read_file',
    eventType: 'end', eventAt: '2026-11-29T00:00:00.000Z', content,
  };
  const stored = {
    key: 'tool-outputs/ws-1/run-1/00004-read_file.txt',
    sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(content, 'utf8'),
  };
  try {
    await service.appendToolEvent({ ...record, summary: content, payload: { type: 'tool_end', content } });
    assert.equal(queries.length, 1);
    assert.ok(queries[0].values.includes(content));
    assert.ok(queries[0].values.includes(JSON.stringify({ type: 'tool_end', content })));

    await service.recordToolOutputAudit(record, stored);
    assert.equal(queries.length, 2);
    const { text, values } = queries[1];
    assert.match(text, /^update "agent_run_tool_events"/);
    assert.match(text, /"outputRef" is null/);
    assert.match(text, /sha256\(convert_to\("summary",/);
    assert.match(text, /\("payload" ->> 'content'\) = "summary"/);
    assert.match(text, /jsonb_set\("payload", '\{content\}',/);
    assert.ok(values.includes(stored.key));
    assert.ok(values.includes(stored.sha256));
    assert.ok(values.includes(capToolEventText(content)));
    assert.ok(!values.includes(content));

    await service.recordToolOutputAudit({ ...record, eventType: 'start' }, stored);
    assert.equal(queries.length, 3);
    assert.doesNotMatch(queries[2].text, /jsonb_set|summary/);
    assert.ok(!queries[2].values.includes(content));
  } finally {
    await db.destroy();
  }
});
