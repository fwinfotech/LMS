import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { decide, type NotificationEvent, type UserRules } from '@repo/notifications';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import type { NotificationService } from './notifications/service';

/**
 * 051 US2 routing integration tests (T028). Every produced notification persists the ENGINE's exact
 * decision — action + scheduledFor + non-empty reasons[] — IDENTICAL to what `decide()` returns for the
 * same inputs (FR-006/007/009). The service feeds + persists the engine; it never re-implements it.
 * Covers deliver-now / quiet-hours-defer / digest-batch / urgent-bypass (US2 scenarios 1–5).
 */
describe.skipIf(!hasTestDb)('notifications routing (US2 integration)', () => {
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

  const produceAt = (ws: string, actor: string, recipient: string, source: string, at: string, importance: 'low' | 'normal' | 'high' | 'urgent' = 'normal') =>
    service.produceAndRoute({ workspaceId: ws, actorId: actor, kind: 'mention', sourceId: source, sourceChange: `${source}@1`, candidates: [recipient], at, importance, summary: 's' });

  it('scenario 1: a normal event with no rules persists action=deliver, scheduled now, reason "delivered immediately"', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    const at = '2026-06-21T12:00:00.000Z';
    const [row] = (await produceAt(ws, bob, alice, task, at)).persisted;
    expect(row!.action).toBe('deliver');
    expect(row!.reasons).toContain('delivered immediately');
  });

  it('scenario 2: quiet hours defers a normal in-window event to the window end, with the quiet-hours reason', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { quietStartHour: 22, quietEndHour: 7 });
    const at = '2026-06-21T23:00:00.000Z';
    const [row] = (await produceAt(ws, bob, alice, task, at)).persisted;

    // Identical to the engine for the same inputs (FR-007/009).
    const ev: NotificationEvent = { id: 'x', importance: 'normal', channel: 'in_app', at };
    const rules: UserRules = { quietHours: { startHour: 22, endHour: 7 }, digest: null, urgentBypass: true };
    const engine = decide(ev, rules, new Date(at));
    expect(row!.action).toBe('defer');
    expect(row!.action).toBe(engine.action);
    expect(row!.scheduledFor).toBe(engine.at);
    expect(row!.scheduledFor).toBe('2026-06-22T07:00:00.000Z');
    expect(row!.reasons).toEqual(engine.reasons);
    expect(row!.reasons.join(' ')).toMatch(/quiet hours/);
  });

  it('scenario 3: a daily digest batches a low/normal event to the digest hour with the digest reason', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { digestHour: 8 });
    const at = '2026-06-21T14:00:00.000Z';
    const [row] = (await produceAt(ws, bob, alice, task, at, 'low')).persisted;
    expect(row!.action).toBe('batch');
    expect(row!.scheduledFor).toBe('2026-06-22T08:00:00.000Z');
    expect(row!.reasons.join(' ')).toMatch(/digest/);
  });

  it('scenario 4: an urgent event bypasses quiet hours (delivered immediately, reason "urgent: bypass")', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { quietStartHour: 22, quietEndHour: 7 });
    const at = '2026-06-21T23:30:00.000Z';
    const [row] = (await produceAt(ws, bob, alice, task, at, 'urgent')).persisted;
    expect(row!.action).toBe('deliver');
    expect(row!.reasons.some((r) => r.includes('bypass'))).toBe(true);
  });

  it('scenario 5: the persisted reasons[] are non-empty and byte-identical to decide() (determinism)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await setPrefs(ws, alice, { quietStartHour: 22, quietEndHour: 7, digestHour: 8 });
    const at = '2026-06-21T23:00:00.000Z';
    const [row] = (await produceAt(ws, bob, alice, task, at, 'normal')).persisted;
    const engine = decide(
      { id: 'x', importance: 'normal', channel: 'in_app', at },
      { quietHours: { startHour: 22, endHour: 7 }, digest: { atHour: 8 }, urgentBypass: true },
      new Date(at),
    );
    expect(row!.reasons.length).toBeGreaterThan(0);
    expect(row!.reasons).toEqual(engine.reasons);
    expect(row!.action).toBe(engine.action);
    expect(row!.scheduledFor).toBe(engine.at);
  });
});
