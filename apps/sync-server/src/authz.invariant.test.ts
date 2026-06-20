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

  // 056 US1 (SC-001/SC-002): the ownership-aware check at the route boundary. A non-creator member
  // can no longer PATCH/DELETE another member's node (closing the active "any member edits any node"
  // hole); the creator and an org_admin still can.
  describe('OWNERSHIP-HOLE-CLOSURE at the route boundary', () => {
    const hdr = (ws: string, account: string, role = 'member') => ({
      'x-account-id': account,
      'x-workspace-id': ws,
      'x-role': role,
    });

    const createAsA = async (ws: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: hdr(ws, 'memberA'),
        payload: { type: 'Task', properties: { title: 'A owns this' } },
      });
      expect(res.statusCode).toBe(201);
      return res.json().data.id as string;
    };

    it('a non-creator member cannot PATCH or DELETE; the node is unchanged', async () => {
      const ws = await newWs();
      const id = await createAsA(ws);

      const patch = await app.inject({
        method: 'PATCH',
        url: `/v1/nodes/${id}`,
        headers: hdr(ws, 'memberB'),
        payload: { properties: { title: 'hijacked' } },
      });
      expect(patch.statusCode).toBe(403);
      expect(patch.json().error.code).toBe('FORBIDDEN');

      const del = await app.inject({ method: 'DELETE', url: `/v1/nodes/${id}`, headers: hdr(ws, 'memberB') });
      expect(del.statusCode).toBe(403);
      expect(del.json().error.code).toBe('FORBIDDEN');

      // Unchanged: still the original title, still present.
      const read = await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: hdr(ws, 'memberA') });
      expect(read.json().data.properties.title).toBe('A owns this');
    });

    it('the creator can PATCH; an org_admin can DELETE', async () => {
      const ws = await newWs();
      const id = await createAsA(ws);

      const patch = await app.inject({
        method: 'PATCH',
        url: `/v1/nodes/${id}`,
        headers: hdr(ws, 'memberA'),
        payload: { properties: { title: 'edited by owner' } },
      });
      expect(patch.statusCode).toBe(200);
      expect(patch.json().data.properties.title).toBe('edited by owner');

      const del = await app.inject({
        method: 'DELETE',
        url: `/v1/nodes/${id}`,
        headers: hdr(ws, 'anAdmin', 'org_admin'),
      });
      expect(del.statusCode).toBe(204);
    });

    it('GET exposes createdBy so the UI can show ownership (FR-002)', async () => {
      const ws = await newWs();
      const id = await createAsA(ws);
      const read = await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: hdr(ws, 'memberA') });
      expect(read.json().data.createdBy).toBe('memberA');
    });
  });
});
