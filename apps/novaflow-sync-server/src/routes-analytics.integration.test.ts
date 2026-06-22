/**
 * 049 analytics surface integration (US3 prerequisite, T033). /v1/analytics/cpm and /v1/analytics/board
 * EXTEND epic 048's @repo/analytics contract — they return workspace-scoped results, honor an
 * optional selection scope, and return a typed error (not 500) on an uncomputable analytic. DB-backed;
 * skips cleanly without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('routes-analytics cpm/board (integration)', () => {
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
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });

  const mkTask = async (ws: string, title: string, estimate?: number, status = 'open') =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws),
        payload: { type: 'Task', properties: { title, status, ...(estimate !== undefined ? { estimate } : {}) } },
      })
    ).json().data.id as string;

  it('board returns one workspace-scoped row per task and honors a selection scope', async () => {
    const ws = await newWs();
    const other = await newWs();
    const t1 = await mkTask(ws, 'One', 3);
    const t2 = await mkTask(ws, 'Two', 5);
    await mkTask(other, 'Foreign', 8);

    const board = await app.inject({ method: 'POST', url: '/v1/analytics/board', headers: h(ws), payload: {} });
    expect(board.statusCode).toBe(200);
    const rows = board.json().data.rows as Array<{ id: string; title: string }>;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual([t1, t2].sort());

    // Selection scope narrows to t1 only.
    const scoped = await app.inject({
      method: 'POST',
      url: '/v1/analytics/board',
      headers: h(ws),
      payload: { selection: [t1] },
    });
    expect(scoped.json().data.rows).toHaveLength(1);
    expect(scoped.json().data.scoped).toBe(true);
  });

  it('cpm returns a workspace schedule and honors a selection scope', async () => {
    const ws = await newWs();
    const a = await mkTask(ws, 'A', 2);
    const b = await mkTask(ws, 'B', 3);
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: b, to: a, type: 'depends_on' } });

    const cpm = await app.inject({ method: 'POST', url: '/v1/analytics/cpm', headers: h(ws), payload: {} });
    expect(cpm.statusCode).toBe(200);
    expect(cpm.json().data.tasks.length).toBeGreaterThanOrEqual(2);

    const scoped = await app.inject({
      method: 'POST',
      url: '/v1/analytics/cpm',
      headers: h(ws),
      payload: { selection: [a] },
    });
    expect(scoped.json().data.tasks.every((t: { id: string }) => t.id === a)).toBe(true);
  });

  it('a dependency cycle returns a typed VALIDATION_FAILED (never a 500)', async () => {
    const ws = await newWs();
    const a = await mkTask(ws, 'A', 1);
    const b = await mkTask(ws, 'B', 1);
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: a, to: b, type: 'depends_on' } });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: b, to: a, type: 'depends_on' } });

    const cpm = await app.inject({ method: 'POST', url: '/v1/analytics/cpm', headers: h(ws), payload: {} });
    expect(cpm.statusCode).toBe(422);
    expect(cpm.json().error.code).toBe('VALIDATION_FAILED');
    expect(cpm.json().error.details.reason).toBe('DEPENDENCY_CYCLE');
  });

  it('cross-workspace: B never sees A board contents', async () => {
    const a = await newWs();
    const b = await newWs();
    await mkTask(a, 'A-only', 4);
    const board = await app.inject({ method: 'POST', url: '/v1/analytics/board', headers: h(b), payload: {} });
    expect(board.json().data.rows).toEqual([]);
  });
});
