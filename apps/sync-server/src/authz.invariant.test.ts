import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * AUTHZ-API (Art. III): role gating from @novaflow/permissions is enforced at the HTTP
 * boundary — a guest cannot perform write actions, while reads remain allowed.
 */
describe.skipIf(!hasTestDb)('AUTHZ-API: role gating at the HTTP boundary', () => {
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

  it('a guest cannot create a node (403); a member can (201)', async () => {
    const ws = await newWs();
    const guest = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { 'x-account-id': 'g', 'x-workspace-id': ws, 'x-role': 'guest' },
      payload: { type: 'Task', properties: { title: 'x' } },
    });
    expect(guest.statusCode).toBe(403);
    expect(guest.json().error.code).toBe('FORBIDDEN');

    const member = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { 'x-account-id': 'm', 'x-workspace-id': ws, 'x-role': 'member' },
      payload: { type: 'Task', properties: { title: 'x' } },
    });
    expect(member.statusCode).toBe(201);
  });

  it('a guest may still read via query (200)', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: { 'x-account-id': 'g', 'x-workspace-id': ws, 'x-role': 'guest' },
      payload: { query: 'tasks()' },
    });
    expect(res.statusCode).toBe(200);
  });
});
