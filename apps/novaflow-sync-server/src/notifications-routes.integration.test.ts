import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import type { NotificationService } from './notifications/service';

/**
 * 051 US1 inbox route integration tests (T017/T018) over a real DB. Covers list (newest-first, unread
 * filter, paginated), unread-count, mark-read, mark-all-read under the { data, meta } envelope, plus
 * the tenancy + cross-recipient isolation (US1 scenarios 5–6: no W2-origin row reaches a W1 principal;
 * reading another member's notification is denied with a typed code, never a 500). Skips without
 * TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('notifications inbox routes (US1 integration)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  let service: NotificationService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({
      pool,
      enableRateLimit: false,
      onNotifications: ({ service: s }) => {
        service = s;
      },
    });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async (name = 'W') =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name])).rows[0]!.id;

  const addMember = async (ws: string, email: string, role = 'member') => {
    const id = (
      await pool.query<{ id: string }>(`INSERT INTO accounts(email, display_name) VALUES($1,$2) RETURNING id`, [email, email])
    ).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };

  const mkTask = (ws: string, account: string, title = 'T') =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account), payload: { type: 'Task', properties: { title } } })
      .then((r) => r.json().data.id as string);

  const h = (ws: string, account: string, role = 'member') => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': role,
  });

  // Produce a mention event directly through the service (the producer path), returning persisted rows.
  const mention = async (ws: string, actor: string, recipient: string, sourceId: string, summary = 'mentioned you', change = 'v1') => {
    return service.produceAndRoute({
      workspaceId: ws,
      actorId: actor,
      kind: 'mention',
      sourceId,
      sourceChange: `${sourceId}@${change}`,
      candidates: [recipient],
      at: new Date().toISOString(),
      summary,
    });
  };

  it('scenario 1: a mention produces one unread notification with actor + "why fired" trace', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    await mention(ws, bob, alice, task, 'Bob mentioned you');

    const res = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, alice) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].actorId).toBe(bob);
    expect(body.data[0].status).toBe('pending');
    expect(body.data[0].reasons.length).toBeGreaterThan(0);
    expect(body.data[0].reasons[0]).toMatch(/delivered immediately/);
    expect(body.data[0].sourceId).toBe(task);
  });

  it('scenario 2: unread filter returns exactly the unread, newest-first, and unread-count matches', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const t1 = await mkTask(ws, bob, 'one');
    const t2 = await mkTask(ws, bob, 'two');
    const t3 = await mkTask(ws, bob, 'three');
    await mention(ws, bob, alice, t1, 'first');
    await mention(ws, bob, alice, t2, 'second');
    await mention(ws, bob, alice, t3, 'third');

    const list = await app.inject({ method: 'GET', url: '/v1/notifications?status=unread', headers: h(ws, alice) });
    expect(list.json().data).toHaveLength(3);
    // Newest-first.
    expect(list.json().data[0].summary).toBe('third');

    const count = await app.inject({ method: 'GET', url: '/v1/notifications/unread-count', headers: h(ws, alice) });
    expect(count.json().data.count).toBe(3);
  });

  it('scenario 3: marking one read drops the unread count by one (idempotent no-op on re-mark)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    const [row] = (await mention(ws, bob, alice, task)).persisted;

    const read = await app.inject({ method: 'POST', url: `/v1/notifications/${row!.id}/read`, headers: h(ws, alice) });
    expect(read.statusCode).toBe(200);
    expect(read.json().data.status).toBe('read');

    let count = await app.inject({ method: 'GET', url: '/v1/notifications/unread-count', headers: h(ws, alice) });
    expect(count.json().data.count).toBe(0);

    // Re-marking is a no-op; count stays at 0 (never below zero — edge case).
    await app.inject({ method: 'POST', url: `/v1/notifications/${row!.id}/read`, headers: h(ws, alice) });
    count = await app.inject({ method: 'GET', url: '/v1/notifications/unread-count', headers: h(ws, alice) });
    expect(count.json().data.count).toBe(0);
  });

  it('scenario 4: mark-all-read takes the unread count to 0', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const t1 = await mkTask(ws, bob, 'a');
    const t2 = await mkTask(ws, bob, 'b');
    await mention(ws, bob, alice, t1);
    await mention(ws, bob, alice, t2);

    const all = await app.inject({ method: 'POST', url: '/v1/notifications/read-all', headers: h(ws, alice) });
    expect(all.json().data.changed).toBe(2);
    const count = await app.inject({ method: 'GET', url: '/v1/notifications/unread-count', headers: h(ws, alice) });
    expect(count.json().data.count).toBe(0);
  });

  it('scenario 5: a W2-origin notification is NEVER returned to a W1 principal (workspace isolation)', async () => {
    const w1 = await newWs('W1');
    const w2 = await newWs('W2');
    const aliceW1 = await addMember(w1, 'alice@w1.com');
    const bobW2 = await addMember(w2, 'bob@w2.com');
    const aliceW2 = await addMember(w2, 'alice@w2.com');
    const taskW2 = await mkTask(w2, bobW2);
    await mention(w2, bobW2, aliceW2, taskW2, 'w2 only');

    // Alice in W1 fetches her inbox — no W2 row appears.
    const res = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(w1, aliceW1) });
    expect(res.json().data).toHaveLength(0);
  });

  it('scenario 6: reading a notification addressed to another member is denied with a typed code (no 500)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const carol = await addMember(ws, 'carol@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    const task = await mkTask(ws, bob);
    const [carolNotif] = (await mention(ws, bob, carol, task)).persisted;

    // Alice tries to mark Carol's notification read.
    const res = await app.inject({ method: 'POST', url: `/v1/notifications/${carolNotif!.id}/read`, headers: h(ws, alice) });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect(res.statusCode).not.toBe(500);

    // And it is not in Alice's list.
    const list = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, alice) });
    expect(list.json().data).toHaveLength(0);
  });

  it('the actor is never notified about their own action (self-notify exclusion)', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const task = await mkTask(ws, bob);
    const result = await mention(ws, bob, bob, task); // bob mentions himself
    expect(result.produced).toBe(0);
    const list = await app.inject({ method: 'GET', url: '/v1/notifications', headers: h(ws, bob) });
    expect(list.json().data).toHaveLength(0);
  });

  it('pagination: limit/offset slices the list', async () => {
    const ws = await newWs();
    const bob = await addMember(ws, 'bob@x.com');
    const alice = await addMember(ws, 'alice@x.com');
    for (let i = 0; i < 5; i++) {
      const t = await mkTask(ws, bob, `t${i}`);
      await mention(ws, bob, alice, t, `s${i}`);
    }
    const page = await app.inject({ method: 'GET', url: '/v1/notifications?limit=2&offset=1', headers: h(ws, alice) });
    expect(page.json().data).toHaveLength(2);
    expect(page.json().meta.limit).toBe(2);
    expect(page.json().meta.offset).toBe(1);
  });
});
