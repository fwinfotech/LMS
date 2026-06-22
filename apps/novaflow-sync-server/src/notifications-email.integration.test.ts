import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { Clock } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { FakeEmailAdapter } from './notifications/email-transport.fake';
import type { NotificationService } from './notifications/service';
import type { NotificationWorker } from './notifications/worker';

function mutableClock(start: string): Clock & { set: (iso: string) => void } {
  let ms = new Date(start).getTime();
  return { now: () => new Date(ms), set: (iso: string) => (ms = new Date(iso).getTime()) };
}

/**
 * 051 US3 email integration tests (T035) using the capturing FakeEmailAdapter. One email per
 * deliver-now item with actor/summary/deep-link; a single combined digest email per batch hour; no
 * email when email disabled but in_app on; transient-failure retry yields exactly one email; `push`
 * records queued/unsupported with no error. Skips without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('notifications email transport (US3 integration)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  // Each test builds its own app so the email adapter / clock are scoped to the case.
  async function harness(email: FakeEmailAdapter, clock: Clock) {
    let service!: NotificationService;
    let worker!: NotificationWorker;
    const app = buildApp({
      pool,
      enableRateLimit: false,
      notificationClock: clock,
      notificationEmailAdapter: email,
      onNotifications: ({ service: s, worker: w }) => {
        service = s;
        worker = w;
      },
    });
    await app.ready();
    return { app, service, worker };
  }

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const addMember = async (ws: string, email: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'member')`, [ws, id]);
    return id;
  };
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });

  it('scenario 1: one email per deliver-now item with actor + summary + a deep link', async () => {
    const email = new FakeEmailAdapter();
    const clock = mutableClock('2026-06-21T12:00:00.000Z');
    const { app, service, worker } = await harness(email, clock);
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      const task = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, bob), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id);
      await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { categoryChannels: { mention: ['email'] } } });
      await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: clock.now().toISOString(), summary: 'Bob mentioned you' });

      await worker.runOnce();
      expect(email.toAddress('alice@x.com')).toHaveLength(1);
      const msg = email.toAddress('alice@x.com')[0]!;
      expect(msg.subject).toMatch(/Bob mentioned you/);
      expect(msg.body).toMatch(new RegExp(bob));
      expect(msg.links[0]).toMatch(new RegExp(task));
    } finally {
      await app.close();
    }
  });

  it('scenario 2: a digest hour combines a recipient`s batch into ONE email (not one each)', async () => {
    const email = new FakeEmailAdapter();
    const clock = mutableClock('2026-06-21T14:00:00.000Z');
    const { app, service, worker } = await harness(email, clock);
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { digestHour: 8, categoryChannels: { mention: ['email'] } } });
      for (let i = 0; i < 3; i++) {
        const task = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, bob), payload: { type: 'Task', properties: { title: `T${i}` } } }).then((r) => r.json().data.id);
        await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: clock.now().toISOString(), importance: 'low', summary: `update ${i}` });
      }
      // At the digest hour → ONE combined email.
      clock.set('2026-06-22T08:00:00.000Z');
      const r = await worker.runOnce();
      expect(r.digests).toBe(1);
      expect(email.toAddress('alice@x.com')).toHaveLength(1);
      expect(email.toAddress('alice@x.com')[0]!.subject).toMatch(/3 updates/);
    } finally {
      await app.close();
    }
  });

  it('scenario 3: email disabled but in_app on → inbox records it, NO email sent', async () => {
    const email = new FakeEmailAdapter();
    const clock = mutableClock('2026-06-21T12:00:00.000Z');
    const { app, service, worker } = await harness(email, clock);
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      const task = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, bob), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id);
      // Default: mention → in_app (no email override).
      await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: clock.now().toISOString(), summary: 's' });
      await worker.runOnce();
      expect(email.sent).toHaveLength(0);
      const list = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, alice) });
      expect(list.json().data).toHaveLength(1);
      expect(list.json().data[0].channel).toBe('in_app');
    } finally {
      await app.close();
    }
  });

  it('scenario 4: a transient failure then retry yields EXACTLY ONE email (no duplicate, no loss)', async () => {
    const email = new FakeEmailAdapter({ failTimes: 1 });
    const clock = mutableClock('2026-06-21T12:00:00.000Z');
    const { app, service, worker } = await harness(email, clock);
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      const task = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, bob), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id);
      await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { categoryChannels: { mention: ['email'] } } });
      const [row] = (await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: clock.now().toISOString(), summary: 's' })).persisted;

      await worker.runOnce(); // first attempt fails transiently
      expect(email.sent).toHaveLength(0);
      await worker.runOnce(); // retry succeeds
      await worker.runOnce(); // a further pass must not re-send
      expect(email.toAddress('alice@x.com')).toHaveLength(1);

      const status = (await pool.query<{ s: string }>(`SELECT properties->>'status' AS s FROM nodes WHERE id=$1`, [row!.id])).rows[0]!.s;
      expect(status).toBe('sent');
    } finally {
      await app.close();
    }
  });

  it('scenario 5: push targeted records queued/unsupported with no error (routing not broken)', async () => {
    const email = new FakeEmailAdapter();
    const clock = mutableClock('2026-06-21T12:00:00.000Z');
    const { app, service, worker } = await harness(email, clock);
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      const task = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, bob), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id);
      await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { categoryChannels: { mention: ['push'] } } });
      const [row] = (await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: clock.now().toISOString(), summary: 's' })).persisted;
      expect(row!.channel).toBe('push');

      // The worker dispatches push → queued/unsupported (no throw). The item is marked sent (delivered=queued).
      const r = await worker.runOnce();
      expect(r.failed).toBe(0);
      expect(email.sent).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});
