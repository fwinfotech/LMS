import { GraphService, PgEdgeRepository, PgNodeRepository } from '@repo/graph-core';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { goalProgress } from './goal-progress';

/**
 * INV-CYCLE-TERMINATION (goal scope) (046, FR-017; Acceptance 4): a `part_of`/`child_of` cycle in a
 * Goal subtree — including a self-`part_of` Goal — terminates and counts each leaf exactly once. The
 * roll-up composes the cycle-safe recursive-CTE primitive.
 */
describe.skipIf(!hasTestDb)('INV-CYCLE-TERMINATION (goal roll-up)', () => {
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

  it('terminates and counts each leaf once when the subtree has a cycle', async () => {
    const ws = await newWs();
    const goal = await graph.createNode({ workspaceId: ws, type: 'Goal', properties: { title: 'G' } });
    const child = await graph.createNode({ workspaceId: ws, type: 'Goal', properties: { title: 'child' } });
    const t1 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 't1', status: 'done' } });
    const t2 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 't2', status: 'open' } });
    // child part_of goal; t1 part_of child; t2 part_of goal.
    await graph.linkNodes({ workspaceId: ws, from: child.id, to: goal.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: t1.id, to: child.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: t2.id, to: goal.id, type: 'part_of' });
    // CYCLE: goal part_of child (back-edge) — must not loop or double-count.
    await graph.linkNodes({ workspaceId: ws, from: goal.id, to: child.id, type: 'part_of' });

    const r = await goalProgress({ pool }, ws, goal.id);
    // Two leaves (t1 done, t2 open); each counted once → 50%.
    expect(r.totalCount).toBe(2);
    expect(r.completeCount).toBe(1);
    expect(r.fraction).toBe(0.5);
  });

  it('a self-part_of Goal is excluded from its own roll-up and does not loop', async () => {
    const ws = await newWs();
    const goal = await graph.createNode({ workspaceId: ws, type: 'Goal', properties: { title: 'G' } });
    const t1 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 't1', status: 'done' } });
    await graph.linkNodes({ workspaceId: ws, from: t1.id, to: goal.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: goal.id, to: goal.id, type: 'part_of' }); // self-loop

    const r = await goalProgress({ pool }, ws, goal.id);
    expect(r.totalCount).toBe(1);
    expect(r.completeCount).toBe(1);
    expect(r.fraction).toBe(1);
  });
});
