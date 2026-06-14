import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * API-TENANT-SCOPE (Art. II): the HTTP boundary enforces workspace isolation end-to-end — a
 * node created as workspace W is not readable, queryable, patchable, or deletable as another
 * workspace V.
 */
describe.skipIf(!hasTestDb)('API-TENANT-SCOPE: HTTP enforces workspace isolation', () => {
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
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });

  it('blocks cross-workspace read/query/patch/delete', async () => {
    const w = await newWs();
    const v = await newWs();
    const id = (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(w),
        payload: { type: 'Task', properties: { title: 'secret' } },
      })
    ).json().data.id as string;

    expect((await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: h(v) })).statusCode).toBe(404);

    const vQuery = await app.inject({ method: 'POST', url: '/v1/query', headers: h(v), payload: { query: 'tasks()' } });
    expect(vQuery.json().data.nodes).toEqual([]);

    const wQuery = await app.inject({ method: 'POST', url: '/v1/query', headers: h(w), payload: { query: 'tasks()' } });
    expect(wQuery.json().data.nodes).toHaveLength(1);

    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/v1/nodes/${id}`,
          headers: h(v),
          payload: { properties: { status: 'done' } },
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/v1/nodes/${id}`, headers: h(v) })).statusCode).toBe(404);
  });
});
