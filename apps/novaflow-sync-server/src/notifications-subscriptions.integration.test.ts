import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import type { NotificationService } from './notifications/service';

/**
 * 051 US5 subscription-sourced notifications (T045, FR-013). The follow/unfollow surface is OWNED by
 * Epic 050 (`POST/DELETE /v1/nodes/:id/follow`); this epic CONSUMES the `subscribed_to` edges to fan
 * out: follow → change-by-other → notify; unfollow → change → no notify; self-change → no self-notify;
 * double-subscribe is idempotent (one notify); the per-node mute toggle refuses a node the member can
 * not read. Skips without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('notifications subscriptions (US5 integration)', () => {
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

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const addMember = async (ws: string, email: string, role = 'member') => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };
  const h = (ws: string, account: string, role = 'member') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);
  const follow = (ws: string, account: string, node: string) =>
    app.inject({ method: 'POST', url: `/v1/nodes/${node}/follow`, headers: h(ws, account), payload: {} });
  const unfollow = (ws: string, account: string, node: string) =>
    app.inject({ method: 'DELETE', url: `/v1/nodes/${node}/follow`, headers: h(ws, account) });
  const change = (ws: string, actor: string, node: string, v: string) =>
    service.produceNodeChange({ workspaceId: ws, actorId: actor, nodeId: node, sourceChange: `${node}@${v}`, at: new Date().toISOString(), summary: 'node changed' });

  it('scenario 1: follow → change-by-other → the subscriber is notified', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await follow(ws, alice, task);
    const result = await change(ws, bob, task, '1');
    expect(result.persisted.map((n) => n.recipientId)).toEqual([alice]);
  });

  it('scenario 2: unfollow → change → no new notification', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await follow(ws, alice, task);
    await unfollow(ws, alice, task);
    const result = await change(ws, bob, task, '2');
    expect(result.produced).toBe(0);
  });

  it('scenario 3: the actor changing their OWN subscribed node is not self-notified', async () => {
    const ws = await newWs();
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, alice);
    await follow(ws, alice, task);
    const result = await change(ws, alice, task, '3'); // alice both follows AND is the actor
    expect(result.produced).toBe(0);
  });

  it('scenario 4: double-subscribe is idempotent → exactly one notification on a change', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await follow(ws, alice, task);
    await follow(ws, alice, task); // retry — set-like
    const result = await change(ws, bob, task, '4');
    expect(result.persisted).toHaveLength(1);
  });

  it('scenario 5: the per-node mute toggle refuses a node the member can not read (typed error, no 500)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const guest = await addMember(ws, 'g@x.com', 'guest');
    const task = await mkTask(ws, bob);
    // A guest cannot read the task → the mute toggle is refused (the read gate throws a typed error).
    const res = await app.inject({ method: 'PATCH', url: `/v1/nodes/${task}/notification-preference`, headers: h(ws, guest, 'guest'), payload: { muted: true } });
    expect([403, 404]).toContain(res.statusCode);
    expect(res.statusCode).not.toBe(500);
    expect(res.json().error.code).toBeTruthy();
  });

  it('a member CAN mute a node they follow, and the mute is stored as a per-node category override', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await follow(ws, alice, task);
    const res = await app.inject({ method: 'PATCH', url: `/v1/nodes/${task}/notification-preference`, headers: h(ws, alice), payload: { muted: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.muted).toBe(true);
    expect(res.json().data.categoryChannels[`node:${task}`]).toEqual([]);
  });
});
