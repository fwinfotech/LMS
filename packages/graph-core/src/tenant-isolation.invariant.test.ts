import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { GraphService } from './application/graph-service';
import { PgEdgeRepository } from './infrastructure/pg-edge-repository';
import { PgNodeRepository } from './infrastructure/pg-node-repository';

/**
 * TENANT-ISOLATED (Art. II, GATE): graph data created in workspace A is never reachable
 * from workspace B — not by read, query, update, delete, traversal, impact, or linking.
 * This is the gate every workspace-scoped feature depends on.
 */
describe.skipIf(!hasTestDb)('TENANT-ISOLATED: graph data never crosses workspaces', () => {
  let pool: Pool;
  let svc: GraphService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    svc = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool) });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWorkspace = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const mkTask = async (ws: string, title: string) =>
    (await svc.createNode({ workspaceId: ws, type: 'Task', properties: { title } })).id;

  it('a node in A is invisible + immutable from B', async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const node = await svc.createNode({ workspaceId: a, type: 'Task', properties: { title: 'secret' } });

    expect(await svc.query(b, {})).toEqual([]);
    await expect(svc.getNode(b, node.id)).rejects.toThrow(/not found/);
    await expect(svc.updateNode(b, node.id, { status: 'done' })).rejects.toThrow(/not found/);
    await expect(svc.deleteNode(b, node.id)).rejects.toThrow(/not found/);

    // Still fully present in A.
    expect((await svc.query(a, {})).map((n) => n.id)).toEqual([node.id]);
  });

  it('edges, traversal, and impact are workspace-scoped', async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const a1 = await mkTask(a, 'a1');
    const a2 = await mkTask(a, 'a2');
    await svc.linkNodes({ workspaceId: a, from: a1, to: a2, type: 'depends_on' });

    expect(await svc.outgoing(b, a1, 'depends_on')).toEqual([]);
    expect(await svc.incoming(b, a2, 'depends_on')).toEqual([]);
    await expect(svc.impact(b, a1)).rejects.toThrow(/not found/);

    const r = await svc.impact(a, a1);
    expect(r.upstream).toEqual([a2]);
  });

  it('cannot link across workspaces (both endpoints must be in the same workspace)', async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const inA = await mkTask(a, 'a');
    const inB = await mkTask(b, 'b');
    await expect(
      svc.linkNodes({ workspaceId: a, from: inA, to: inB, type: 'depends_on' }),
    ).rejects.toThrow(/must both exist/);
  });
});
