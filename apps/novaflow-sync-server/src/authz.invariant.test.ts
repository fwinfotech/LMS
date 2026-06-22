import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * AUTHZ-API (Art. III): role gating from @repo/permissions is enforced at the HTTP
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

/**
 * INV-SHARE-LEAK (045 FR-024/FR-027, SC-005) + cross-workspace share-denied (FR-025): a shared view's
 * visible set is the intersection of (query matches) and (the SHARER can read), recomputed on every
 * open; a W1 share is unresolvable from a W2 context; a revoked share denies access; a read-only link
 * grants no mutation. The set-exclusion property itself is proven at the unit level
 * (permissions/share-scope.invariant.test.ts via ShareScope.forShare).
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-SHARE-LEAK: shared views are leak-proof + workspace-isolated', () => {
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
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('SW') RETURNING id`)).rows[0]!.id;
  const h = (ws: string, account = 'sharer', role = 'member') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });

  // Seed: sharer A owns a View matching all open Tasks in workspace W; recipient B is a member of W.
  const seed = async () => {
    const ws = await newWs();
    const mkTask = async (title: string, status: string) =>
      (
        await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, 'sharer'), payload: { type: 'Task', properties: { title, status } } })
      ).json().data.id as string;
    const t1 = await mkTask('open one', 'open');
    const t2 = await mkTask('open two', 'open');
    await mkTask('done one', 'done'); // not matched by status: open
    const view = (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws, 'sharer'),
        payload: { type: 'View', properties: { name: 'Open tasks', collection: 'tasks', query: 'tasks(filter: {status: "open"})', render: { renderer: 'table', options: {} } } },
      })
    ).json().data.id as string;
    return { ws, view, matched: [t1, t2] };
  };

  it('a member share resolves to exactly the matched, sharer-readable set', async () => {
    const { ws, view, matched } = await seed();
    // Share with recipient B.
    const share = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { recipient: 'recipientB' } });
    expect(share.statusCode).toBe(201);

    const resolved = await app.inject({ method: 'GET', url: `/v1/views/${view}/resolve`, headers: h(ws, 'recipientB') });
    expect(resolved.statusCode).toBe(200);
    const ids = (resolved.json().data.nodes as Array<{ id: string }>).map((n) => n.id).sort();
    expect(ids).toEqual([...matched].sort());
  });

  it('a member share is idempotent on (view, recipient) — re-sharing reuses one edge', async () => {
    const { ws, view } = await seed();
    const a = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { recipient: 'recipientB' } });
    const b = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { recipient: 'recipientB' } });
    expect(a.json().data.id).toBe(b.json().data.id);
    const edges = await pool.query(`SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='shared_with' AND deleted IS NULL`, [ws, view]);
    expect(edges.rowCount).toBe(1);
  });

  it('a W1 view is unresolvable from a W2 context (FR-025)', async () => {
    const { view } = await seed();
    const other = await newWs();
    const res = await app.inject({ method: 'GET', url: `/v1/views/${view}/resolve`, headers: h(other, 'intruder') });
    // Cross-workspace: the View is not found in W2's scope.
    expect(res.statusCode).toBe(404);
  });

  it('a non-recipient member cannot resolve a view not shared with them', async () => {
    const { ws, view } = await seed();
    const res = await app.inject({ method: 'GET', url: `/v1/views/${view}/resolve`, headers: h(ws, 'strangerC') });
    expect(res.statusCode).toBe(403);
  });

  it('a read-only link resolves the leak-proof set and a revoked link denies access (FR-027)', async () => {
    const { ws, view, matched } = await seed();
    const link = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { link: true } });
    expect(link.statusCode).toBe(201);
    const token = link.json().data.token as string;
    const shareId = link.json().data.id as string;

    const open = await app.inject({ method: 'GET', url: `/v1/views/resolve?token=${encodeURIComponent(token)}` });
    expect(open.statusCode).toBe(200);
    const ids = (open.json().data.nodes as Array<{ id: string }>).map((n) => n.id).sort();
    expect(ids).toEqual([...matched].sort());

    // Revoke the link → the next open is denied (FR-027).
    const revoke = await app.inject({ method: 'DELETE', url: `/v1/views/${view}/shares/${shareId}`, headers: h(ws, 'sharer') });
    expect(revoke.statusCode).toBe(204);
    const denied = await app.inject({ method: 'GET', url: `/v1/views/resolve?token=${encodeURIComponent(token)}` });
    expect(denied.statusCode).toBe(404);
  });

  it('a revoked node drops from a shared view on the NEXT open (recomputed each time)', async () => {
    const { ws, view, matched } = await seed();
    await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { recipient: 'recipientB' } });

    // Delete (soft) one matched task → it no longer matches the query → drops on recompute.
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${matched[0]}`, headers: h(ws, 'sharer') });
    const resolved = await app.inject({ method: 'GET', url: `/v1/views/${view}/resolve`, headers: h(ws, 'recipientB') });
    const ids = (resolved.json().data.nodes as Array<{ id: string }>).map((n) => n.id);
    expect(ids).not.toContain(matched[0]);
    expect(ids).toContain(matched[1]);
  });

  it('there is no mutation route keyed by a share token (read-only by construction, FR-026)', async () => {
    const { ws, view } = await seed();
    const link = await app.inject({ method: 'POST', url: `/v1/views/${view}/shares`, headers: h(ws, 'sharer'), payload: { link: true } });
    const token = link.json().data.token as string;
    // A token only resolves via GET; attempting to write a node carrying only the token (no principal)
    // is unauthenticated → 401. The share grants read visibility only.
    const write = await app.inject({ method: 'POST', url: '/v1/nodes', payload: { type: 'Task', properties: { title: 'x', token } } });
    expect(write.statusCode).toBe(401);
  });
});
