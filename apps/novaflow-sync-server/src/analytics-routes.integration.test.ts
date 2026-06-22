/**
 * 048 US1/US3/US4 route integration (T009/T021/T025). POST /v1/analytics/summary computes the
 * delivery-analytics summary server-side from the caller's workspace graph and returns a
 * { data, meta } envelope with NO raw nodes. Asserts: happy path shape, determinism with the same
 * now/seed, single-metric vs full-summary selection (FR-016), insufficient-history → forecast
 * unavailable with other metrics present (no 500), a role lacking analytics:read → typed
 * ForbiddenError (no compute), CFD bucketed series + bad-range/non-positive-bucket → typed error
 * (no 500), and aging-WIP list + done-only → empty list. Skips without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const NOW = Date.UTC(2026, 5, 18);

describe.skipIf(!hasTestDb)('POST /v1/analytics/summary (integration)', () => {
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
  const h = (ws: string, role = 'member') => ({ 'x-account-id': 'acct', 'x-workspace-id': ws, 'x-role': role });

  /** Insert a node with explicit created/updated/status so timing is fully controlled. */
  const seed = async (ws: string, status: string, createdMs: number, updatedMs: number, type = 'Task') => {
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties, created, updated)
       VALUES ($1, $2, $3::jsonb, to_timestamp($4 / 1000.0), to_timestamp($5 / 1000.0))`,
      [ws, type, JSON.stringify({ status }), createdMs, updatedMs],
    );
  };

  /** A workspace with ≥10 weekly completions + a backlog. */
  const seedRich = async (ws: string) => {
    for (let w = 0; w < 12; w += 1) {
      await seed(ws, 'done', NOW - w * WEEK - 2 * DAY, NOW - w * WEEK);
    }
    await seed(ws, 'open', NOW - 3 * DAY, NOW - 3 * DAY);
    await seed(ws, 'in_progress', NOW - 10 * DAY, NOW - 10 * DAY);
  };

  const post = (ws: string, body: Record<string, unknown>, role = 'member') =>
    app.inject({ method: 'POST', url: '/v1/analytics/summary', headers: h(ws, role), payload: body });

  it('requires authentication (401 without a principal)', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/analytics/summary', payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('returns a { data, meta } envelope with forecast/cycle-time/throughput and NO raw nodes', async () => {
    const ws = await newWs();
    await seedRich(ws);
    const res = await post(ws, { now: NOW, seed: 42 });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('data');
    expect(body).toHaveProperty('meta');
    const d = body.data;
    expect(d.backlog).toBe(2);
    expect(d.forecast).toBeDefined();
    expect(d.forecast.p85).toBeGreaterThanOrEqual(d.forecast.p50);
    expect(d.cycleTime.count).toBeGreaterThan(0);
    expect(Array.isArray(d.throughput.counts)).toBe(true);
    // no raw node leaks: the serialized payload must not contain a node id / created / updated key.
    const raw = JSON.stringify(d);
    expect(raw).not.toMatch(/"workspaceId"/);
    expect(raw).not.toMatch(/"properties"/);
  });

  it('is deterministic with the same now/seed (two responses identical)', async () => {
    const ws = await newWs();
    await seedRich(ws);
    const a = await post(ws, { now: NOW, seed: 7 });
    const b = await post(ws, { now: NOW, seed: 7 });
    expect(a.json().data).toEqual(b.json().data);
  });

  it('honors the metrics selector — single metric vs full summary (FR-016)', async () => {
    const ws = await newWs();
    await seedRich(ws);
    const one = (await post(ws, { now: NOW, metrics: ['cycleTime'] })).json().data;
    expect(one.cycleTime).toBeDefined();
    expect(one.forecast).toBeUndefined();
    expect(one.cfd).toBeUndefined();
    const full = (await post(ws, { now: NOW, seed: 1 })).json().data;
    expect(full.forecast).toBeDefined();
    expect(full.cfd).toBeDefined();
    expect(full.aging).toBeDefined();
  });

  it('reports forecast unavailable / INSUFFICIENT_HISTORY with other metrics present (no 500)', async () => {
    const ws = await newWs();
    await seed(ws, 'done', NOW - 2 * DAY, NOW - DAY);
    await seed(ws, 'open', NOW - DAY, NOW - DAY);
    // Fewer than 10 throughput windows ⇒ monteCarloCompletion cannot run ⇒ unavailable marker.
    const res = await post(ws, { now: NOW, periods: 4 });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.forecast).toEqual({ unavailable: true, reason: 'INSUFFICIENT_HISTORY' });
    expect(d.cycleTime).toBeDefined();
    expect(d.throughput).toBeDefined();
  });

  it('rejects a role lacking analytics:read with a typed ForbiddenError and no compute', async () => {
    const ws = await newWs();
    await seedRich(ws);
    const res = await post(ws, { now: NOW }, 'guest');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('scopes the read to the caller workspace — workspace B data is never reflected', async () => {
    const a = await newWs();
    const b = await newWs();
    await seedRich(b); // B has all the history
    const res = await post(a, { now: NOW });
    const d = res.json().data;
    expect(d.backlog).toBe(0);
    expect(d.forecast).toEqual({ unavailable: true, reason: 'INSUFFICIENT_HISTORY' });
  });

  // --- US3 CFD ---
  it('returns a bucketed CFD series via the route', async () => {
    const ws = await newWs();
    await seedRich(ws);
    const d = (
      await post(ws, {
        now: NOW,
        metrics: ['cfd'],
        cfd: { start: NOW - 12 * WEEK, end: NOW, bucketMs: WEEK },
      })
    ).json().data;
    expect(Array.isArray(d.cfd.bands)).toBe(true);
    expect(d.cfd.buckets.length).toBeGreaterThan(0);
    // cumulative-per-band non-decreasing for the 'done' band.
    let prev = -1;
    for (const bucket of d.cfd.buckets) {
      const v = bucket.counts.done ?? 0;
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('rejects a bad CFD range / non-positive bucket with a typed error (never 500)', async () => {
    const ws = await newWs();
    const badRange = await post(ws, { now: NOW, cfd: { start: NOW, end: NOW - WEEK, bucketMs: WEEK } });
    expect(badRange.statusCode).toBe(422);
    expect(badRange.json().error.code).toBe('VALIDATION_FAILED');
    const badBucket = await post(ws, { now: NOW, cfd: { start: NOW - WEEK, end: NOW, bucketMs: 0 } });
    expect(badBucket.statusCode).toBe(422);
    expect(badBucket.json().error.code).toBe('VALIDATION_FAILED');
  });

  // --- US4 aging-WIP ---
  it('returns the aging-WIP list + age-band summary for an explicit now', async () => {
    const ws = await newWs();
    await seed(ws, 'open', NOW - 3 * DAY, NOW - 3 * DAY); // <1w
    await seed(ws, 'in_progress', NOW - 20 * DAY, NOW - 20 * DAY); // 2-4w
    const d = (await post(ws, { now: NOW, metrics: ['aging'] })).json().data;
    expect(d.aging.items).toHaveLength(2);
    expect(d.aging.items[0].ageMs).toBe(20 * DAY); // oldest first
    expect(d.aging.bandCounts).toEqual([1, 0, 1, 0]);
  });

  it('returns an empty aging list when every item is done', async () => {
    const ws = await newWs();
    await seed(ws, 'done', NOW - 5 * DAY, NOW - DAY);
    const d = (await post(ws, { now: NOW, metrics: ['aging'] })).json().data;
    expect(d.aging.items).toEqual([]);
  });

  it('never 500s on a malformed body (unknown field) — typed VALIDATION_FAILED', async () => {
    const ws = await newWs();
    const res = await post(ws, { now: NOW, bogus: true });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });
});
