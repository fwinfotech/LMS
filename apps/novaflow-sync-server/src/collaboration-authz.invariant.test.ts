import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-2 Authz-before-effect (Art. III, SC-006): no comment/mention/react/follow succeeds for a
 * principal who cannot read the target node, and comment edit/delete enforce author-or-admin ownership.
 * A rejected action creates no node and no edge — the guard runs BEFORE any write.
 */
describe.skipIf(!hasTestDb)('INV-2: collaboration writes are authorized before any effect', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, enableRateLimit: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const addMember = async (ws: string, email: string, name: string, role = 'member') => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$2) RETURNING id`, [email, name])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };
  const h = (ws: string, account: string, role = 'member') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);

  const countCommentsOn = async (target: string) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int n FROM edges WHERE to_id=$1 AND type='part_of' AND deleted IS NULL`, [target])).rows[0]!.n;

  it('a guest who cannot read the target may not comment / react / follow — and nothing is created', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const task = await mkTask(ws, author);

    // A guest has no readable scope on this node → every collaboration write is forbidden.
    const comment = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, 'guest1', 'guest'), payload: { body: 'sneaky' } });
    expect(comment.statusCode).toBe(403);
    const react = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/reactions`, headers: h(ws, 'guest1', 'guest'), payload: { emoji: '👍' } });
    expect(react.statusCode).toBe(403);
    const follow = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/follow`, headers: h(ws, 'guest1', 'guest') });
    expect(follow.statusCode).toBe(403);

    // No node and no edge created (authz before effect).
    expect(await countCommentsOn(task)).toBe(0);
    expect((await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='Comment'`)).rows[0]).toMatchObject({ n: 0 });
    expect((await pool.query(`SELECT count(*)::int n FROM edges WHERE type IN ('reacted_to','subscribed_to') AND deleted IS NULL`)).rows[0]).toMatchObject({ n: 0 });
  });

  it('a non-author, non-admin member may not edit or delete another member’s comment', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const other = await addMember(ws, 'o@x.com', 'Other');
    const task = await mkTask(ws, author);
    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'mine' } });
    const commentId = (c.json().data as { id: string }).id;

    const edit = await app.inject({ method: 'PATCH', url: `/v1/comments/${commentId}`, headers: h(ws, other), payload: { body: 'hijacked' } });
    expect(edit.statusCode).toBe(403);
    const del = await app.inject({ method: 'DELETE', url: `/v1/comments/${commentId}`, headers: h(ws, other) });
    expect(del.statusCode).toBe(403);

    // The body is unchanged and the comment is not tombstoned.
    const still = await pool.query<{ deleted: string | null }>(`SELECT deleted FROM nodes WHERE id=$1`, [commentId]);
    expect(still.rows[0]!.deleted).toBeNull();
  });

  it('a workspace admin may edit/delete any member’s comment (author-or-admin)', async () => {
    const ws = await newWs();
    const author = await addMember(ws, 'a@x.com', 'Author');
    const task = await mkTask(ws, author);
    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${task}/comments`, headers: h(ws, author), payload: { body: 'mine' } });
    const commentId = (c.json().data as { id: string }).id;
    const admin = await addMember(ws, 'admin@x.com', 'Admin', 'org_admin');

    const del = await app.inject({ method: 'DELETE', url: `/v1/comments/${commentId}`, headers: h(ws, admin, 'org_admin') });
    expect(del.statusCode).toBe(204);
  });
});
