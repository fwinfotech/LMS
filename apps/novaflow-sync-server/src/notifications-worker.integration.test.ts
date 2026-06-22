import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { Clock } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { FakeEmailAdapter } from './notifications/email-transport.fake';
import type { NotificationService } from './notifications/service';
import type { NotificationWorker } from './notifications/worker';

/** A clock the test advances by hand. */
function mutableClock(start: string): Clock & { set: (iso: string) => void } {
  let ms = new Date(start).getTime();
  return { now: () => new Date(ms), set: (iso: string) => (ms = new Date(iso).getTime()) };
}

/**
 * 051 US2 + polish worker integration tests (T029/T052). A due `defer`/`batch` item transitions to
 * delivered exactly once at its scheduledFor; a not-yet-due item is left pending; a large fan-out gets
 * one notify each with no drops/dupes; a permanently-failing transport marks failed within the retry
 * budget while staying inbox-visible. Skips without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('notifications delivery worker (US2 integration)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let service: NotificationService;
  let worker: NotificationWorker;
  let email: FakeEmailAdapter;
  const clock = mutableClock('2026-06-21T23:00:00.000Z');

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    email = new FakeEmailAdapter();
    app = buildApp({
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
  });
  beforeEach(() => {
    clock.set('2026-06-21T23:00:00.000Z');
    email.sent.length = 0;
    return resetDatabase(pool);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const addMember = async (ws: string, email: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'member')`, [ws, id]);
    return id;
  };
  const h = (ws: string, account: string) => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': 'member' });
  const mkTask = (ws: string, account: string) =>
    app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title: 'T' } } }).then((r) => r.json().data.id as string);
  const setPrefs = (ws: string, account: string, body: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, account), payload: body });
  const statusOf = async (id: string) =>
    (await pool.query<{ s: string }>(`SELECT properties->>'status' AS s FROM nodes WHERE id=$1`, [id])).rows[0]!.s;
  const produce = (ws: string, actor: string, recipient: string, source: string, at: string, importance: 'low' | 'normal' = 'normal') =>
    service.produceAndRoute({ workspaceId: ws, actorId: actor, kind: 'mention', sourceId: source, sourceChange: `${source}@1`, candidates: [recipient], at, importance, summary: 's' });

  it('scenario 6: a deferred item delivers EXACTLY ONCE when its scheduledFor arrives; not before', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { quietStartHour: 22, quietEndHour: 7 });
    const [row] = (await produce(ws, bob, alice, task, '2026-06-21T23:00:00.000Z')).persisted;
    expect(row!.action).toBe('defer');
    expect(row!.scheduledFor).toBe('2026-06-22T07:00:00.000Z');

    // Before the window end → not due, left pending.
    clock.set('2026-06-22T06:00:00.000Z');
    let r = await worker.runOnce();
    expect(r.delivered).toBe(0);
    expect(await statusOf(row!.id)).toBe('pending');

    // At the window end → delivered exactly once.
    clock.set('2026-06-22T07:00:00.000Z');
    r = await worker.runOnce();
    expect(r.delivered).toBe(1);
    expect(await statusOf(row!.id)).toBe('sent');

    // A second pass delivers nothing more (exactly-once).
    r = await worker.runOnce();
    expect(r.delivered).toBe(0);
  });

  it('a deliver-now item becomes sent on the first worker pass', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    const [row] = (await produce(ws, bob, alice, task, clock.now().toISOString())).persisted;
    const r = await worker.runOnce();
    expect(r.delivered).toBe(1);
    expect(await statusOf(row!.id)).toBe('sent');
  });

  it('T052 large fan-out: ≥100 recipients get one notify each; the worker delivers each exactly once', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const task = await mkTask(ws, bob);
    const recipients: string[] = [];
    for (let i = 0; i < 100; i++) recipients.push(await addMember(ws, `r${i}@x.com`));
    const at = clock.now().toISOString();
    const result = await service.produceAndRoute({
      workspaceId: ws,
      actorId: bob,
      kind: 'mention',
      sourceId: task,
      sourceChange: `${task}@1`,
      candidates: recipients,
      at,
      summary: 'storm',
    });
    expect(result.produced).toBe(100);

    const r = await worker.runOnce();
    expect(r.delivered).toBe(100);
    const sent = await pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM nodes WHERE workspace_id=$1 AND type='notification' AND properties->>'status'='sent'`,
      [ws],
    );
    expect(Number(sent.rows[0]!.n)).toBe(100);
    // No duplicate effect per channel: one delivery ledger row per notification.
    const ledger = await pool.query<{ n: string }>(`SELECT count(*)::int AS n FROM notification_deliveries WHERE workspace_id=$1`, [ws]);
    expect(Number(ledger.rows[0]!.n)).toBe(100);
  });

  it('T052 a recipient removed from the workspace is NOT delivered to (pending item left pending)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { quietStartHour: 22, quietEndHour: 7 });
    const [row] = (await produce(ws, bob, alice, task, '2026-06-21T23:00:00.000Z')).persisted;
    expect(row!.action).toBe('defer');

    // Remove Alice from the workspace before her deferred item is due.
    await pool.query(`DELETE FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`, [ws, alice]);

    clock.set('2026-06-22T07:00:00.000Z');
    const r = await worker.runOnce();
    expect(r.delivered).toBe(0);
    // The item is left pending (not delivered to a removed member).
    expect(await statusOf(row!.id)).toBe('pending');
  });

  it('T052 permanently-failing transport marks failed within the retry budget, still inbox-visible', async () => {
    // Email channel with an adapter that always fails (failTimes huge).
    const failing = new FakeEmailAdapter({ failTimes: 1_000 });
    const localClock = mutableClock('2026-06-21T12:00:00.000Z');
    let localService!: NotificationService;
    let localWorker!: NotificationWorker;
    const localApp = buildApp({
      pool,
      enableRateLimit: false,
      notificationClock: localClock,
      notificationEmailAdapter: failing,
      onNotifications: ({ service: s, worker: w }) => {
        localService = s;
        localWorker = w;
      },
    });
    await localApp.ready();
    try {
      const ws = await newWs();
      const bob = await addMember(ws, 'bob@x.com');
      const alice = await addMember(ws, 'alice@x.com');
      const task = await mkTask(ws, bob);
      await setPrefs(ws, alice, { categoryChannels: { mention: ['email'] } });
      const [row] = (await localService.produceAndRoute({
        workspaceId: ws,
        actorId: bob,
        kind: 'mention',
        sourceId: task,
        sourceChange: `${task}@1`,
        candidates: [alice],
        at: localClock.now().toISOString(),
        summary: 's',
      })).persisted;
      expect(row!.channel).toBe('email');

      // Run the worker enough times to exhaust the bounded budget (default 5).
      for (let i = 0; i < 6; i++) await localWorker.runOnce();
      expect(await statusOf(row!.id)).toBe('failed');
      // Still visible in the inbox (signal never silently lost) — the node exists and is returned to her.
      const list = await localApp.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, alice) });
      expect(list.json().data.some((n: { id: string }) => n.id === row!.id)).toBe(true);
    } finally {
      await localApp.close();
    }
  });
});
