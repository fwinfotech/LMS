import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-1 Tenant isolation (Art. II, SC-001): no Comment node or mentions/reacted_to/subscribed_to edge
 * is readable, listable, or traversable across workspace boundaries. A workspace-B principal must NOT
 * be able to read, list, or traverse a workspace-A comment / mention / reaction / follow.
 */
describe.skipIf(!hasTestDb)('INV-1: collaboration artifacts never cross workspace boundaries', () => {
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

  const newWs = async (name: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name])).rows[0]!.id;
  const addMember = async (ws: string, email: string, name: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$2) RETURNING id`, [email, name])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'member')`, [ws, id]);
    return id;
  };
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);

  it('a workspace-B principal cannot read/list/traverse a workspace-A comment, mention, reaction, or follow', async () => {
    const wsA = await newWs('A');
    const wsB = await newWs('B');
    const alice = await addMember(wsA, 'alice@a.com', 'Alice');
    const bob = await addMember(wsB, 'bob@b.com', 'Bob');
    const taskA = await mkTask(wsA, alice);

    // Alice comments (mentioning herself), reacts, follows in workspace A.
    const c = await app.inject({ method: 'POST', url: `/v1/nodes/${taskA}/comments`, headers: h(wsA, alice), payload: { body: 'secret @Alice' } });
    const commentId = (c.json().data as { id: string }).id;
    await app.inject({ method: 'POST', url: `/v1/nodes/${taskA}/reactions`, headers: h(wsA, alice), payload: { emoji: '👍' } });
    await app.inject({ method: 'POST', url: `/v1/nodes/${taskA}/follow`, headers: h(wsA, alice) });

    // Bob (workspace B) cannot read the workspace-A comment thread (the target is a typed 404).
    const listB = await app.inject({ method: 'GET', url: `/v1/nodes/${taskA}/comments`, headers: h(wsB, bob) });
    expect(listB.statusCode).toBe(404);

    // Bob cannot read the workspace-A comment as a node (cross-workspace → 404, never leaks the body).
    const readCommentB = await app.inject({ method: 'GET', url: `/v1/nodes/${commentId}`, headers: h(wsB, bob) });
    expect(readCommentB.statusCode).toBe(404);

    // Bob cannot read the workspace-A reactions / cannot traverse to them.
    const reactionsB = await app.inject({ method: 'GET', url: `/v1/nodes/${taskA}/reactions`, headers: h(wsB, bob) });
    expect(reactionsB.statusCode).toBe(404);

    // Bob's own inbox + subscriptions never surface workspace-A artifacts.
    const inboxB = (await app.inject({ method: 'GET', url: '/v1/mentions/inbox', headers: h(wsB, bob) })).json().data as unknown[];
    expect(inboxB).toHaveLength(0);
    const subsB = (await app.inject({ method: 'GET', url: '/v1/subscriptions', headers: h(wsB, bob) })).json().data as unknown[];
    expect(subsB).toHaveLength(0);

    // And Alice's own inbox in workspace A does see her self-mention — proving the inbox works, the
    // isolation above is real (not a blanket-empty bug).
    const inboxA = (await app.inject({ method: 'GET', url: '/v1/mentions/inbox', headers: h(wsA, alice) })).json().data as Array<{ id: string }>;
    expect(inboxA.map((x) => x.id)).toEqual([commentId]);
  });
});
