import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@repo/graph-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeContext } from './context';
import { NovaqlExecutor } from './executor';

/**
 * INV-CYCLE-TERMINATION (046, FR-004, SC-003; Acceptance 3): a transitive traversal over an edge
 * type that contains a cycle terminates, visits each reachable node at most once, and includes each
 * node in the result exactly once — a diamond fan-in is counted once, never duplicated, never a hang.
 */
describe.skipIf(!hasTestDb)('INV-CYCLE-TERMINATION (multi-hop traversal)', () => {
  let pool: Pool;
  let exec: NovaqlExecutor;
  let graph: GraphService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    exec = new NovaqlExecutor(pool);
    graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool) });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const anon = makeContext(null);

  it('terminates on a cycle and counts each node exactly once', async () => {
    const ws = await newWs();
    const a = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'A' } });
    const b = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'B' } });
    const c = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'C' } });
    // Cycle: A -> B -> C -> A (depends_on).
    await graph.linkNodes({ workspaceId: ws, from: a.id, to: b.id, type: 'depends_on' });
    await graph.linkNodes({ workspaceId: ws, from: b.id, to: c.id, type: 'depends_on' });
    await graph.linkNodes({ workspaceId: ws, from: c.id, to: a.id, type: 'depends_on' });

    const r = await exec.run(ws, `tasks(filter: {id: "${a.id}"}) ->depends_on*-> tasks`, anon);
    expect(r.kind).toBe('nodes');
    if (r.kind === 'nodes') {
      const titles = r.nodes.map((n) => n.properties.title).sort();
      // From A: reaches its transitive descendants B and C exactly once. The cycle back to the seed A
      // is pruned by the path guard (A is already on the path) — termination, no duplicates, no hang.
      expect(titles).toEqual(['B', 'C']);
      expect(new Set(r.nodes.map((n) => n.id)).size).toBe(r.nodes.length); // no duplicates
    }
  });

  it('counts a diamond fan-in exactly once', async () => {
    const ws = await newWs();
    // root -> l, root -> r, l -> sink, r -> sink (sink reachable by two paths).
    const root = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'root' } });
    const l = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'l' } });
    const rr = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'r' } });
    const sink = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'sink' } });
    await graph.linkNodes({ workspaceId: ws, from: root.id, to: l.id, type: 'depends_on' });
    await graph.linkNodes({ workspaceId: ws, from: root.id, to: rr.id, type: 'depends_on' });
    await graph.linkNodes({ workspaceId: ws, from: l.id, to: sink.id, type: 'depends_on' });
    await graph.linkNodes({ workspaceId: ws, from: rr.id, to: sink.id, type: 'depends_on' });

    const r = await exec.run(ws, `tasks(filter: {id: "${root.id}"}) ->depends_on*-> tasks`, anon);
    if (r.kind === 'nodes') {
      const sinkCount = r.nodes.filter((n) => n.properties.title === 'sink').length;
      expect(sinkCount).toBe(1);
      expect(r.nodes.map((n) => n.properties.title).sort()).toEqual(['l', 'r', 'sink']);
    }
  });

  it('a self-loop edge terminates without re-emitting the seed', async () => {
    const ws = await newWs();
    const a = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'A' } });
    await graph.linkNodes({ workspaceId: ws, from: a.id, to: a.id, type: 'depends_on' });
    const r = await exec.run(ws, `tasks(filter: {id: "${a.id}"}) ->depends_on*-> tasks`, anon);
    // The self-loop back to the seed is pruned by the path guard: termination, no infinite loop.
    if (r.kind === 'nodes') expect(r.nodes).toEqual([]);
  });
});
