/**
 * NAMED SAFETY INVARIANT — DASHBOARDS-TENANT-SCOPE (049 SC-005, FR-018; Constitution II). A member of
 * workspace B never receives workspace A's dashboards, widget results, or counts across list/get/resolve.
 * Mirrors api-tenant-scope.invariant.test.ts. DB-backed; skips cleanly without TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('INVARIANT DASHBOARDS-TENANT-SCOPE: workspace isolation of dashboards', () => {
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

  it('workspace B never sees workspace A dashboards via list/get/resolve', async () => {
    const a = await newWs();
    const b = await newWs();

    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(a), payload: { title: 'A-secret' } })
    ).json().data;

    // List from B returns none.
    const listB = await app.inject({ method: 'GET', url: '/v1/dashboards', headers: h(b) });
    expect(listB.json().data).toEqual([]);

    // List from A returns the one.
    const listA = await app.inject({ method: 'GET', url: '/v1/dashboards', headers: h(a) });
    expect(listA.json().data).toHaveLength(1);

    // Get from B is a typed 404 (never reveals existence/content).
    const getB = await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}`, headers: h(b) });
    expect(getB.statusCode).toBe(404);
    expect(getB.json().error.code).toBe('NOT_FOUND');

    // Resolve from B is a typed 404 too.
    const resolveB = await app.inject({ method: 'GET', url: `/v1/dashboards/${dash.id}/resolve`, headers: h(b) });
    expect(resolveB.statusCode).toBe(404);

    // Mutations from B are 404 (cannot patch/delete/add-widget across workspaces).
    expect(
      (await app.inject({ method: 'PATCH', url: `/v1/dashboards/${dash.id}`, headers: h(b), payload: { title: 'x' } }))
        .statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/v1/dashboards/${dash.id}`, headers: h(b) })).statusCode).toBe(
      404,
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/dashboards/${dash.id}/widgets`,
          headers: h(b),
          payload: { kind: 'forecast', sourceRef: 'forecast' },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('an export of workspace A dashboard is unreachable from workspace B', async () => {
    const a = await newWs();
    const b = await newWs();
    const dash = (
      await app.inject({ method: 'POST', url: '/v1/dashboards', headers: h(a), payload: { title: 'A' } })
    ).json().data;
    const exp = await app.inject({
      method: 'POST',
      url: `/v1/dashboards/${dash.id}/export`,
      headers: h(b),
      payload: { format: 'csv' },
    });
    expect(exp.statusCode).toBe(404);
  });
});
