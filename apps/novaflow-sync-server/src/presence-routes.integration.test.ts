import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

interface Viewer {
  accountId: string;
  lastSeen: string;
}

describe.skipIf(!hasTestDb)('presence routes (integration, 052 US2)', () => {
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

  it('heartbeat records presence and returns the current viewer (Acc 1/4)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const account = uuidv7();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${node}/presence`,
      headers: h(ws, account),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const viewers = res.json().data as Viewer[];
    expect(viewers.map((v) => v.accountId)).toEqual([account]);
    expect(typeof viewers[0]!.lastSeen).toBe('string');
  });

  it('two viewers heartbeating the same node are both listed (Acc 2 / SC-006)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    const b = uuidv7();
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, a), payload: {} });
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, b), payload: {} });
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(ws, a) });
    expect(res.statusCode).toBe(200);
    const viewers = res.json().data as Viewer[];
    expect(viewers.map((v) => v.accountId).sort()).toEqual([a, b].sort());
  });

  it('a repeated heartbeat refreshes in place — exactly one row per member+node (Acc 4 / FR-015)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    for (let i = 0; i < 3; i += 1) {
      await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, a), payload: {} });
    }
    const n = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM presence WHERE workspace_id=$1 AND node_id=$2 AND account_id=$3`,
      [ws, node, a],
    );
    expect(Number(n.rows[0]!.n)).toBe(1);
  });

  it('a stale viewer drops off after the expiry window, judged by the SERVER clock (Acc 3 / SC-006)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, a), payload: {} });
    // Force the row's last_seen far into the past (simulate the client stopping for > the window).
    await pool.query(`UPDATE presence SET last_seen = now() - interval '10 minutes' WHERE account_id=$1`, [a]);
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(ws, a) });
    expect(res.json().data).toEqual([]);
  });

  it('leave clears the viewer immediately (Acc 7)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    await app.inject({ method: 'POST', url: `/v1/nodes/${node}/presence`, headers: h(ws, a), payload: {} });
    const del = await app.inject({ method: 'DELETE', url: `/v1/nodes/${node}/presence`, headers: h(ws, a) });
    expect(del.statusCode).toBe(204);
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(ws, a) });
    expect(res.json().data).toEqual([]);
  });

  it('a heartbeat to a missing node returns NOT_FOUND and writes no presence (Acc 6 / FR-017 / SC-009)', async () => {
    const ws = await newWs();
    const missing = uuidv7();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${missing}/presence`,
      headers: h(ws),
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    const n = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM presence WHERE node_id=$1`, [missing]);
    expect(Number(n.rows[0]!.n)).toBe(0);
  });

  it('a heartbeat to another workspace node returns NOT_FOUND, never a leak (FR-018)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const node = await newNode(wsA);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${node}/presence`,
      headers: h(wsB),
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  it('a presence query for a node with no viewers returns an empty success envelope (edge case)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const res = await app.inject({ method: 'GET', url: `/v1/nodes/${node}/presence`, headers: h(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
  });

  it('rate-limits a heartbeat flood from one client (FR-020, edge case)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = uuidv7();
    const statuses: number[] = [];
    // The token bucket capacity is small (5); a tight burst exhausts it and is rejected with 429.
    for (let i = 0; i < 12; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/nodes/${node}/presence`,
        headers: h(ws, a),
        payload: {},
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toContain(429);
    // Even after the flood, exactly one presence row exists (refresh-in-place), never amplified.
    const n = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM presence WHERE account_id=$1`, [a]);
    expect(Number(n.rows[0]!.n)).toBe(1);
  });
});
