import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-PRESENCE-NOT-IN-GRAPH + INV-WORKSPACE-ISOLATION (presence) (052):
 *  - a `viewing` presence NEVER appears in a node's impact / dependency traversal or any history
 *    surface — guaranteed by construction (presence lives in its own table, not `edges`);
 *  - workspace B never sees workspace A's viewers;
 *  - expired presence is never returned and the store does not grow unbounded.
 */
describe.skipIf(!hasTestDb)('INV-PRESENCE-NOT-IN-GRAPH: presence stays out of every graph traversal', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;
  const h = (ws: string, account = uuidv7()) => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': 'member',
  });

  it('after heartbeats, the viewed node has ZERO impact edges — presence is not a graph edge', async () => {
    const ws = await newWs();
    const target = await newNode(ws);
    // Several viewers heartbeat the target node.
    for (let i = 0; i < 3; i += 1) {
      await app.inject({ method: 'POST', url: `/v1/nodes/${target}/presence`, headers: h(ws, uuidv7()), payload: {} });
    }
    // Impact traversal (depends_on/blocks) sees nothing — presence created no edge.
    const impact = await app.inject({ method: 'GET', url: `/v1/nodes/${target}/impact`, headers: h(ws) });
    expect(impact.statusCode).toBe(200);
    const result = impact.json().data as { upstream: string[]; downstream: string[]; cycles: string[][] };
    // Presence created no dependency/impact reachability: the viewers are not upstream or downstream.
    expect(result.upstream).toHaveLength(0);
    expect(result.downstream).toHaveLength(0);
    expect(result.cycles).toHaveLength(0);

    // And no `viewing` edge exists in the edges table at all (presence lives in its own table).
    const edges = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM edges WHERE type='viewing'`);
    expect(Number(edges.rows[0]!.n)).toBe(0);
    // The presence rows DO exist — just not as graph edges.
    const presenceRows = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM presence WHERE node_id=$1`, [target]);
    expect(Number(presenceRows.rows[0]!.n)).toBe(3);
  });

  it('INV-WORKSPACE-ISOLATION: workspace B never sees workspace A viewers', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const node = await newNode(wsA);
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(wsA, uuidv7()), payload: {} });

    // wsB cannot even read presence on a node it doesn't own — it's a not-found, never a leak.
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(wsB) });
    expect(res.statusCode).toBe(404);
  });

  it('expired presence is never returned and the sweep keeps the store bounded (FR-019)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, a), payload: {} });
    // Age the row past any reasonable window.
    await pool.query(`UPDATE presence SET last_seen = now() - interval '1 hour' WHERE account_id=$1`, [a]);

    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(ws, a) });
    expect(res.json().data).toEqual([]); // expired → not returned

    // The PgPresenceStore.sweep removes expired rows so the table stays proportional to active viewers.
    const { PgPresenceStore } = await import('@repo/presence/pg');
    const removed = await new PgPresenceStore(pool).sweep(new Date(), 45_000);
    expect(removed).toBeGreaterThanOrEqual(1);
    const remaining = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM presence`);
    expect(Number(remaining.rows[0]!.n)).toBe(0);
  });
});
