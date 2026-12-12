import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

const enabled = process.env.RUN_KNOWLEDGE_BASE_INTEGRATION === '1';

test('moving a knowledge source authorizes both bases', { skip: !enabled }, async (t) => {
  process.env.DATABASE_URL ||= 'postgres://helpudoc:helpudoc@127.0.0.1:5432/helpudoc';
  const { resetBackendEnvCacheForTests } = await import('../src/config/env');
  const { DatabaseService } = await import('../src/services/databaseService');
  const { KnowledgeBaseService } = await import('../src/services/knowledgeBaseService');
  const { DEFAULT_KNOWLEDGE_BASE_ID } = await import('../src/types/knowledge');
  resetBackendEnvCacheForTests();

  const database = new DatabaseService();
  const db = database.getDb();
  const suffix = randomUUID().slice(0, 8);
  const [teamA, teamB, teamC] = [randomUUID(), randomUUID(), randomUUID()];
  const [destOnlyLead, bothLead, admin] = [randomUUID(), randomUUID(), randomUUID()];
  const [baseA, baseB, baseC] = [randomUUID(), randomUUID(), randomUUID()];
  const workspaceId = randomUUID();
  let sourceId = 0;

  const baseOf = async () => String((await db('knowledge_sources').where({ id: sourceId }).first()).knowledgeBaseId);
  const putIn = (knowledgeBaseId: string) => db('knowledge_sources').where({ id: sourceId }).update({ knowledgeBaseId });
  const denied = (error: any) => error?.statusCode === 403;
  const untilSomeoneWaitsOnALock = async () => {
    for (let i = 0; i < 100; i += 1) {
      const { rows } = await db.raw('select 1 from pg_locks where not granted limit 1');
      if (rows.length) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('the move never waited on the row lock');
  };

  try {
    await database.initialize();
    const service = new KnowledgeBaseService(database, {} as any);

    await db('users').insert([destOnlyLead, bothLead, admin].map((id, i) => ({
      id, externalId: `kb-move-${suffix}-${i}`, email: `kb-move-${suffix}-${i}@example.test`, displayName: 'KB move', isAdmin: id === admin,
    })));
    await db('groups').insert([
      { id: teamA, name: `kb-move A ${suffix}` },
      { id: teamB, name: `kb-move B ${suffix}` },
      { id: teamC, name: `kb-move C ${suffix}` },
    ]);
    const lead = (userId: string, teamId: string) => [
      db('group_members').insert({ groupId: teamId, userId }),
      db('team_role_bindings').insert({ teamId, userId, role: 'lead' }),
    ];
    await Promise.all([...lead(destOnlyLead, teamB), ...lead(bothLead, teamA), ...lead(bothLead, teamB)]);
    await db('knowledge_bases').insert([
      { id: baseA, slug: `knowledge/kb-move-a-${suffix}`, name: `kb-move A ${suffix}`, ownerTeamId: teamA, status: 'draft', isDefault: false },
      { id: baseB, slug: `knowledge/kb-move-b-${suffix}`, name: `kb-move B ${suffix}`, ownerTeamId: teamB, status: 'draft', isDefault: false },
      { id: baseC, slug: `knowledge/kb-move-c-${suffix}`, name: `kb-move C ${suffix}`, ownerTeamId: teamC, status: 'draft', isDefault: false },
    ]);
    await db('workspaces').insert({ id: workspaceId, name: 'kb-move', slug: `kb-move-${suffix}`, ownerId: destOnlyLead });
    const [source] = await db('knowledge_sources')
      .insert({ workspaceId, isGlobal: true, title: 'Move me', type: 'text', knowledgeBaseId: baseA })
      .returning('id');
    sourceId = Number(source.id ?? source);

    await t.test('a lead of only the destination cannot pull a source out of another base', async () => {
      await putIn(baseA);
      await assert.rejects(service.addSource(destOnlyLead, baseB, sourceId), denied);
      assert.equal(await baseOf(), baseA);
    });

    await t.test('a lead of both bases can move the source', async () => {
      await putIn(baseA);
      await service.addSource(bothLead, baseB, sourceId);
      assert.equal(await baseOf(), baseB);
    });

    await t.test('a platform admin can move a source out of the default base', async () => {
      await putIn(DEFAULT_KNOWLEDGE_BASE_ID);
      await service.addSource(admin, baseB, sourceId);
      assert.equal(await baseOf(), baseB);
    });

    await t.test('a move that waited on a newer reassignment is re-authorized against it', async () => {
      await putIn(baseA);
      const other = await db.transaction();
      await other('knowledge_sources').where({ id: sourceId }).forUpdate().first();
      const outcome = service.addSource(bothLead, baseB, sourceId).then(() => 'moved', (error) => error);
      await untilSomeoneWaitsOnALock();
      await other('knowledge_sources').where({ id: sourceId }).update({ knowledgeBaseId: baseC });
      await other.commit();
      assert.ok(denied(await outcome), 'the stale move should be refused');
      assert.equal(await baseOf(), baseC);
    });
  } finally {
    if (sourceId) await db('knowledge_sources').where({ id: sourceId }).del();
    await db('knowledge_bases').whereIn('id', [baseA, baseB, baseC]).del();
    await db('workspaces').where({ id: workspaceId }).del();
    await db('groups').whereIn('id', [teamA, teamB, teamC]).del();
    await db('users').whereIn('id', [destOnlyLead, bothLead, admin]).del();
    await db.destroy();
  }
});
