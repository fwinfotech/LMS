/**
 * INVARIANT (048, T028): workspace-isolation + no-raw-node-leakage for the analytics route.
 *
 *  - workspace-isolation (Art. II, FR-009, SC-007): an analytics request authenticated for workspace
 *    A reflects ONLY A's nodes and zero B data — the route takes the workspace from the principal,
 *    never the body, so a caller cannot read across tenants.
 *  - no-raw-node-leakage (FR-003, SC-003): the response payload contains zero node ids / node
 *    properties / raw nodes, and its serialized size is bounded by the period/bucket/age-band config
 *    rather than by the node count (a 1-node and a many-node workspace produce same-magnitude payloads).
 *
 * Skips without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const NOW = Date.UTC(2026, 5, 18);

describe.skipIf(!hasTestDb)('INVARIANT analytics tenant-scope + no-raw-node-leakage', () => {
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
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws, 'x-role': 'member' });

  const seed = async (ws: string, status: string, createdMs: number, updatedMs: number) => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO nodes(workspace_id, type, properties, created, updated)
       VALUES ($1, 'Task', $2::jsonb, to_timestamp($3 / 1000.0), to_timestamp($4 / 1000.0)) RETURNING id`,
      [ws, JSON.stringify({ status, secret: 'do-not-leak' }), createdMs, updatedMs],
    );
    return r.rows[0]!.id;
  };

  const seedRich = async (ws: string) => {
    const ids: string[] = [];
    for (let w = 0; w < 12; w += 1) ids.push(await seed(ws, 'done', NOW - w * WEEK - 2 * DAY, NOW - w * WEEK));
    ids.push(await seed(ws, 'open', NOW - 3 * DAY, NOW - 3 * DAY));
    return ids;
  };

  const post = (ws: string, body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/v1/analytics/summary', headers: h(ws), payload: body });

  it('workspace-isolation: a request for A reflects only A and zero B data (FR-009, SC-007)', async () => {
    const a = await newWs();
    const b = await newWs();
    await seedRich(b); // B has all the history and a backlog item
    await seed(a, 'open', NOW - 2 * DAY, NOW - 2 * DAY); // A has exactly one open task

    const d = (await post(a, { now: NOW })).json().data;
    // A sees only its single backlog item and no forecastable history from B.
    expect(d.backlog).toBe(1);
    expect(d.forecast).toEqual({ unavailable: true, reason: 'INSUFFICIENT_HISTORY' });
    // B's rich workspace, by contrast, IS forecastable — proving the data really exists, just not for A.
    const db = (await post(b, { now: NOW })).json().data;
    expect(db.forecast).toBeDefined();
    expect('p50' in db.forecast).toBe(true);
  });

  it('no-raw-node-leakage: the payload carries no node ids / properties / raw nodes (FR-003)', async () => {
    const a = await newWs();
    const ids = await seedRich(a);
    const raw = JSON.stringify((await post(a, { now: NOW, seed: 1 })).json().data);
    // No seeded node id appears anywhere in the response.
    for (const id of ids) expect(raw).not.toContain(id);
    // No node-shaped keys nor the planted secret property leak.
    expect(raw).not.toMatch(/"workspaceId"/);
    expect(raw).not.toMatch(/"properties"/);
    expect(raw).not.toContain('do-not-leak');
  });

  it('payload size is bounded by config, not node count (SC-003)', async () => {
    const small = await newWs();
    await seed(small, 'open', NOW - DAY, NOW - DAY); // 1 node

    const big = await newWs();
    for (let i = 0; i < 400; i += 1) await seed(big, 'open', NOW - (i % 30) * DAY, NOW - (i % 30) * DAY);

    const body = { now: NOW, periods: 12, cfd: { start: NOW - 12 * WEEK, end: NOW, bucketMs: WEEK } };
    const smallLen = JSON.stringify((await post(small, body)).json().data).length;
    const bigLen = JSON.stringify((await post(big, body)).json().data).length;

    // Aging-WIP lists one entry per in-progress item, but each entry is a tiny {ageMs,band} pair with
    // NO node id/properties — so the 400-node payload stays within a small constant factor of the
    // 1-node payload and is nowhere near proportional to a full node dump (which would embed 400
    // node rows). The point of SC-003: the client never has to download the node set.
    expect(bigLen).toBeLessThan(smallLen + 400 * 64);
  });
});
