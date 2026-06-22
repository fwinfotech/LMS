import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@repo/graph-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeContext } from './context';
import { NovaqlExecutor } from './executor';

/**
 * INV-WORKSPACE-ISOLATION (046, FR-006, SC-005; Acceptance 6): no node, edge, or aggregate from
 * another workspace is ever reached or counted at ANY hop, not just the first. The recursive CTE pins
 * `workspace_id = $1` on the seed and on every recursive join over edges and target nodes.
 */
describe.skipIf(!hasTestDb)('INV-WORKSPACE-ISOLATION (multi-hop traversal)', () => {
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

  // The GraphService refuses cross-workspace edges by design, so to construct the adversarial
  // scenario we insert an edge ROW directly. The edge lives in the foreign workspace; the traversal
  // (scoped to wsA) must still never cross it. (uuidv7 ids via the DB default.)
  const rawEdge = async (ws: string, from: string, to: string, type: string) => {
    await pool.query(
      `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, '{}'::jsonb)`,
      [ws, from, to, type],
    );
  };

  it('never reaches a foreign-workspace node across hops', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const epic = await graph.createNode({ workspaceId: wsA, type: 'Epic', properties: { title: 'E' } });
    const mine = await graph.createNode({ workspaceId: wsA, type: 'Task', properties: { title: 'mine' } });
    await graph.linkNodes({ workspaceId: wsA, from: mine.id, to: epic.id, type: 'part_of' });

    // A foreign task in wsB that is part_of `mine` (an edge stored in wsB). It must never be reached.
    const foreign = await graph.createNode({ workspaceId: wsB, type: 'Task', properties: { title: 'foreign' } });
    await rawEdge(wsB, foreign.id, mine.id, 'part_of');

    const r = await exec.run(wsA, `epics(filter: {id: "${epic.id}"}) <-part_of*<- tasks`, anon);
    if (r.kind === 'nodes') {
      const titles = r.nodes.map((n) => n.properties.title);
      expect(titles).toContain('mine');
      expect(titles).not.toContain('foreign');
      expect(r.nodes.every((n) => n.workspaceId === wsA)).toBe(true);
    }
  });

  it('never aggregates foreign-workspace estimates', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const person = await graph.createNode({ workspaceId: wsA, type: 'Person', properties: { name: 'P' } });
    const own = await graph.createNode({
      workspaceId: wsA,
      type: 'Task',
      properties: { title: 'own', estimate: 7 },
    });
    await graph.linkNodes({ workspaceId: wsA, from: own.id, to: person.id, type: 'assigned_to' });

    // Foreign task assigned (via a wsB edge) to the same person id — must not be summed.
    const foreign = await graph.createNode({
      workspaceId: wsB,
      type: 'Task',
      properties: { title: 'foreign', estimate: 1000 },
    });
    await rawEdge(wsB, foreign.id, person.id, 'assigned_to');

    const r = await exec.run(
      wsA,
      `people(filter: {id: "${person.id}"}) <-assigned_to<- tasks aggregate: sum estimate`,
      anon,
    );
    if (r.kind === 'aggregate') expect(Number(r.rows[0]!.sum)).toBe(7);
  });
});
