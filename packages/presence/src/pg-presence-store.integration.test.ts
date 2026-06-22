import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgPresenceStore } from './pg-presence-store';

const WINDOW = 45_000;

describe.skipIf(!hasTestDb)('PgPresenceStore (integration)', () => {
  let pool: Pool;
  let store: PgPresenceStore;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgPresenceStore(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;
  const acct = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES (gen_random_uuid()||'@x') RETURNING id`))
      .rows[0]!.id;
  const rowCount = async (ws: string, node: string) =>
    Number(
      (
        await pool.query<{ n: string }>(`SELECT count(*) AS n FROM presence WHERE workspace_id=$1 AND node_id=$2`, [
          ws,
          node,
        ])
      ).rows[0]!.n,
    );

  it('heartbeat UPSERT yields exactly ONE row per member+node, refreshed in place (FR-015/SC-007)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = await acct();
    const t0 = new Date('2026-06-20T12:00:00.000Z');
    const t1 = new Date('2026-06-20T12:00:10.000Z');
    await store.heartbeat(ws, node, a, t0);
    await store.heartbeat(ws, node, a, t1);
    await store.heartbeat(ws, node, a, t1);
    expect(await rowCount(ws, node)).toBe(1);
    const active = await store.listActive(ws, node, t1, WINDOW);
    expect(active[0]!.lastSeen).toBe(t1.toISOString());
  });

  it('listActive excludes stale rows by the server clock and lists two distinct viewers (SC-006)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const [a, b] = [await acct(), await acct()];
    const t0 = new Date('2026-06-20T12:00:00.000Z');
    await store.heartbeat(ws, node, a, t0);
    await store.heartbeat(ws, node, b, t0);

    // Within window: both listed.
    let active = await store.listActive(ws, node, new Date(t0.getTime() + 1000), WINDOW);
    expect(active.map((r) => r.accountId).sort()).toEqual([a, b].sort());

    // 'a' refreshes; 'b' goes stale past the window.
    const later = new Date(t0.getTime() + WINDOW + 5000);
    await store.heartbeat(ws, node, a, later);
    active = await store.listActive(ws, node, later, WINDOW);
    expect(active.map((r) => r.accountId)).toEqual([a]);
  });

  it('leave removes the row immediately (FR-016)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const a = await acct();
    const now = new Date('2026-06-20T12:00:00.000Z');
    await store.heartbeat(ws, node, a, now);
    expect(await rowCount(ws, node)).toBe(1);
    await store.leave(ws, node, a);
    expect(await rowCount(ws, node)).toBe(0);
    expect(await store.listActive(ws, node, now, WINDOW)).toEqual([]);
  });

  it('sweep deletes ONLY expired rows and keeps the store bounded (FR-019)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const [a, b] = [await acct(), await acct()];
    const old = new Date('2026-06-20T11:00:00.000Z'); // far past
    const fresh = new Date('2026-06-20T12:00:00.000Z');
    await store.heartbeat(ws, node, a, old);
    await store.heartbeat(ws, node, b, fresh);

    const removed = await store.sweep(fresh, WINDOW);
    expect(removed).toBe(1); // only the old one
    expect(await rowCount(ws, node)).toBe(1);
    expect((await store.listActive(ws, node, fresh, WINDOW)).map((r) => r.accountId)).toEqual([b]);
  });

  it('workspace scoping: another workspace never sees the viewers (Art. II)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    const node = await newNode(wsA);
    const a = await acct();
    const now = new Date('2026-06-20T12:00:00.000Z');
    await store.heartbeat(wsA, node, a, now);
    expect(await store.listActive(wsB, node, now, WINDOW)).toEqual([]);
  });
});
