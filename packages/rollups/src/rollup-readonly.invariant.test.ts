import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@repo/graph-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { goalProgress } from './goal-progress';

/**
 * INV-READ-ONLY-APPEND-PRESERVED (046, FR-031): a derived roll-up is a read-time computation. It
 * never overwrites the stored `Goal.progress` and performs no UPDATE/DELETE — history is preserved
 * (Constitution Art. V). Verified by snapshotting the stored row before/after the computation.
 */
describe.skipIf(!hasTestDb)('INV-READ-ONLY-APPEND-PRESERVED (goal roll-up)', () => {
  let pool: Pool;
  let graph: GraphService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool) });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  it('does not overwrite the stored Goal.progress and writes no rows', async () => {
    const ws = await newWs();
    // Stored progress is a stale lie (99) — the derived value is 0.5; the read must NOT correct it.
    const goal = await graph.createNode({
      workspaceId: ws,
      type: 'Goal',
      properties: { title: 'G', progress: 99 },
    });
    const t1 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 't1', status: 'done' } });
    const t2 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 't2', status: 'open' } });
    await graph.linkNodes({ workspaceId: ws, from: t1.id, to: goal.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: t2.id, to: goal.id, type: 'part_of' });

    const before = (
      await pool.query<{ properties: { progress: number }; updated: Date }>(
        `SELECT properties, updated FROM nodes WHERE id = $1`,
        [goal.id],
      )
    ).rows[0]!;
    const nodeCountBefore = (await pool.query<{ c: string }>(`SELECT count(*) c FROM nodes`)).rows[0]!.c;
    const edgeCountBefore = (await pool.query<{ c: string }>(`SELECT count(*) c FROM edges`)).rows[0]!.c;

    const r = await goalProgress({ pool }, ws, goal.id);
    expect(r.fraction).toBe(0.5); // derived value differs from the stored 99

    const after = (
      await pool.query<{ properties: { progress: number }; updated: Date }>(
        `SELECT properties, updated FROM nodes WHERE id = $1`,
        [goal.id],
      )
    ).rows[0]!;
    // Stored progress untouched; row not re-written; no rows added or removed.
    expect(after.properties.progress).toBe(99);
    expect(new Date(after.updated).getTime()).toBe(new Date(before.updated).getTime());
    expect((await pool.query<{ c: string }>(`SELECT count(*) c FROM nodes`)).rows[0]!.c).toBe(nodeCountBefore);
    expect((await pool.query<{ c: string }>(`SELECT count(*) c FROM edges`)).rows[0]!.c).toBe(edgeCountBefore);
  });
});
