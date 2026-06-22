import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import type { NotificationService } from './notifications/service';

/**
 * INV-051-A (no-leak / self-notify) at the ROUTE BOUNDARY (T030), DB-backed.
 *
 * Re-asserts the producer-level invariant end to end: no notification is ever listed/returned to a
 * non-recipient or a cross-workspace principal, and the producer path never persists a row for the
 * actor or for a recipient who cannot read the source node (a guest, here). Guards Principles II + III.
 * Skips cleanly without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('INV-051-A: no-leak / self-notify (route boundary)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let service: NotificationService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, enableRateLimit: false, onNotifications: ({ service: s }) => (service = s) });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async (name = 'W') => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name])).rows[0]!.id;
  const addMember = async (ws: string, email: string, role = 'member') => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };
  const h = (ws: string, account: string, role = 'member') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);
  const fanOut = (ws: string, actor: string, candidates: string[], source: string) =>
    service.produceAndRoute({ workspaceId: ws, actorId: actor, kind: 'mention', sourceId: source, sourceChange: `${source}@1`, candidates, at: new Date().toISOString(), summary: 's' });

  it('never persists a row for the actor (self-notify) — clause (a)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    const result = await fanOut(ws, bob, [bob, alice], task); // bob is a candidate AND the actor
    expect(result.persisted.some((n) => n.recipientId === bob)).toBe(false);
    expect(result.persisted.map((n) => n.recipientId)).toEqual([alice]);
  });

  it('never persists a row for a recipient who cannot read the source node (a guest) — clause (b)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const member = await addMember(ws, 'm@x.com', 'member');
    const guest = await addMember(ws, 'g@x.com', 'guest');
    const task = await mkTask(ws, bob);
    const result = await fanOut(ws, bob, [member, guest], task);
    // The guest (cannot read) is dropped; the member is notified.
    expect(result.persisted.map((n) => n.recipientId).sort()).toEqual([member]);
  });

  it('a row carries the recipient`s own workspace_id; no W2 row reaches a W1 principal — clause (c)', async () => {
    const w1 = await newWs('W1');
    const w2 = await newWs('W2');
    const aliceW1 = await addMember(w1, 'alice@w1.com');
    const bobW2 = await addMember(w2, 'bob@w2.com');
    const carolW2 = await addMember(w2, 'carol@w2.com');
    const taskW2 = await mkTask(w2, bobW2);
    const result = await fanOut(w2, bobW2, [carolW2], taskW2);
    expect(result.persisted.every((n) => n.workspaceId === w2)).toBe(true);

    // The W1 principal sees nothing of W2.
    const listW1 = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(w1, aliceW1) });
    expect(listW1.json().data).toHaveLength(0);
    const countW1 = await app.inject({ method: 'GET', url: '/v1/notifications/unread-count', headers: h(w1, aliceW1) });
    expect(countW1.json().data.count).toBe(0);
  });

  it('a notification is NEVER listed/returned to a non-recipient principal', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const carol = await addMember(ws, 'carol@x.com');
    const dave = await addMember(ws, 'dave@x.com');
    const task = await mkTask(ws, bob);
    const [carolNotif] = (await fanOut(ws, bob, [carol], task)).persisted;

    // Dave (a workspace member, but not the recipient) cannot see or mutate Carol's notification.
    const list = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, dave) });
    expect(list.json().data).toHaveLength(0);
    const read = await app.inject({ method: 'POST', url: `/v1/notifications/${carolNotif!.id}/read`, headers: h(ws, dave) });
    expect(read.statusCode).toBe(404);
    expect(read.statusCode).not.toBe(500);
  });
});
