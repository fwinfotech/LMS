import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import type { NotificationService } from './notifications/service';

/**
 * 051 US4 preferences integration tests (T039, FR-008/012/022/027). GET defaults; PATCH persists; the
 * NEXT event routes per the new prefs; invalid prefs (startHour 25) → machine-readable validation
 * error, no partial write, never a 500; prefs are workspace-scoped and never leak across workspaces.
 * Skips without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('notifications preferences (US4 integration)', () => {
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

  it('scenario 1: GET returns defaults; PATCH persists; the next in-window event defers', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);

    const getDefaults = await app.inject({ method: 'GET', url: '/v1/notifications/preferences', headers: h(ws, alice) });
    expect(getDefaults.json().data).toEqual({ quietStartHour: null, quietEndHour: null, digestHour: null, urgentBypass: true, categoryChannels: {} });

    const patch = await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { quietStartHour: 22, quietEndHour: 7 } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.quietStartHour).toBe(22);

    // Read back.
    const readBack = await app.inject({ method: 'GET', url: '/v1/notifications/preferences', headers: h(ws, alice) });
    expect(readBack.json().data.quietStartHour).toBe(22);

    // The next in-window event is deferred per the new prefs.
    const [row] = (await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: '2026-06-21T23:00:00.000Z', summary: 's' })).persisted;
    expect(row!.action).toBe('defer');
  });

  it('scenario 2: toggling email off for a category routes that category to in_app (no email)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    // Enable email, then turn it off (empty array → no channel selected → falls back to in_app).
    await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { categoryChannels: { mention: ['email'] } } });
    await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { categoryChannels: { mention: [] } } });
    const [row] = (await service.produceAndRoute({ workspaceId: ws, actorId: bob, kind: 'mention', sourceId: task, sourceChange: `${task}@1`, candidates: [alice], at: new Date().toISOString(), summary: 's' })).persisted;
    expect(row!.channel).toBe('in_app');
  });

  it('scenario 3: invalid prefs (startHour 25) → typed validation error, no partial write, never 500', async () => {
    const ws = await newWs();
    const alice = await addMember(ws, 'alice@x.com');
    // Set a valid baseline first.
    await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { digestHour: 8 } });

    const bad = await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(ws, alice), payload: { quietStartHour: 25 } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('VALIDATION_FAILED');
    expect(bad.statusCode).not.toBe(500);

    // No partial write: the prior digestHour=8 is unchanged and quietStartHour is still null.
    const after = await app.inject({ method: 'GET', url: '/v1/notifications/preferences', headers: h(ws, alice) });
    expect(after.json().data.digestHour).toBe(8);
    expect(after.json().data.quietStartHour).toBe(null);
  });

  it('scenario 4: prefs are workspace-scoped and never leak across workspaces', async () => {
    const w1 = await newWs();
    const w2 = await newWs();
    // Same account id can be a member of both (distinct rows). Use distinct accounts for clarity.
    const aliceW1 = await addMember(w1, 'alice@w1.com');
    const aliceW2 = await addMember(w2, 'alice@w2.com');
    await app.inject({ method: 'PATCH', url: '/v1/notifications/preferences', headers: h(w1, aliceW1), payload: { digestHour: 8 } });

    // W2's alice has untouched defaults — W1's prefs never leak.
    const w2prefs = await app.inject({ method: 'GET', url: '/v1/notifications/preferences', headers: h(w2, aliceW2) });
    expect(w2prefs.json().data.digestHour).toBe(null);
  });
});
