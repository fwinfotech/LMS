import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { envelope } from '@repo/novaflow-shared-kernel';
import { MemoryStorageAdapter } from '@repo/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * EXACTLY-ONCE (Art. VI): a POST replayed with the same Idempotency-Key produces exactly one
 * effect; the replay returns the cached response. Different keys each run the effect.
 */
describe.skipIf(!hasTestDb)('EXACTLY-ONCE: idempotent POST replay', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const appWithCounter = () => {
    const app = buildApp({ pool });
    let count = 0;
    app.post('/effect', async () => {
      count += 1;
      return envelope({ count });
    });
    return { app, getCount: () => count };
  };

  const headers = (key: string) => ({
    'x-account-id': 'a',
    'x-workspace-id': 'w',
    'idempotency-key': key,
  });

  it('runs the effect once across a replay and returns the cached response', async () => {
    const { app, getCount } = appWithCounter();
    const r1 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    const r2 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json()).toEqual(r2.json());
    expect(r1.json()).toEqual({ data: { count: 1 }, meta: {} });
    expect(getCount()).toBe(1);
    await app.close();
  });

  it('runs the effect for each distinct key', async () => {
    const { app, getCount } = appWithCounter();
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k2') });
    expect(getCount()).toBe(2);
    await app.close();
  });

  // 056 US2 (FR-014, SC-009): a retried grant create under the same Idempotency-Key produces exactly
  // one grant edge AND exactly one audit entry — the grant write is an unsafe edge write (Art. VI).
  it('a retried grant create yields exactly one edge + one audit entry', async () => {
    const app = buildApp({ pool });
    await app.ready();

    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('IDEM') RETURNING id`))
      .rows[0]!.id;
    const adminHdr = { 'x-account-id': 'adminA', 'x-workspace-id': ws, 'x-role': 'org_admin' };

    const mk = async (type: string, props: Record<string, unknown>) =>
      (
        await app.inject({ method: 'POST', url: '/v1/nodes', headers: adminHdr, payload: { type, properties: props } })
      ).json().data.id as string;
    const n = await mk('Task', { title: 'N' });
    const subject = await mk('Person', { name: 's' });

    const grantReq = {
      method: 'POST' as const,
      url: `/v1/nodes/${n}/grants`,
      headers: { ...adminHdr, 'idempotency-key': 'grant-k1' },
      payload: { subject, level: 'write' },
    };
    const r1 = await app.inject(grantReq);
    const r2 = await app.inject(grantReq);
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json().data.id).toBe(r2.json().data.id); // same single edge

    const edges = await pool.query(
      `SELECT id FROM edges WHERE workspace_id=$1 AND type='granted_access' AND deleted IS NULL`,
      [ws],
    );
    expect(edges.rowCount).toBe(1);
    const audits = await pool.query(
      `SELECT id FROM audit_log WHERE workspace_id=$1 AND action='grant.created'`,
      [ws],
    );
    expect(audits.rowCount).toBe(1);
    await app.close();
  });
});

/**
 * INVARIANT INV-FINALIZE-EXACTLY-ONCE (058, FR-009, SC-004, edge case "Duplicate finalize"): a finalize
 * retried N× — both with the same Idempotency-Key and as a plain re-call on an already-ready attachment
 * — yields exactly ONE `ready` node and ONE set of stored bytes, never duplicates or an error storm.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-FINALIZE-EXACTLY-ONCE', () => {
  let pool: Pool;
  let app: ReturnType<typeof buildApp>;
  let storage: MemoryStorageAdapter;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    storage = new MemoryStorageAdapter();
    app = buildApp({ pool, storage, enableReaper: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const h = (ws: string) => ({ 'x-account-id': 'u1', 'x-workspace-id': ws, 'x-role': 'member' });

  const setup = async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('FIN') RETURNING id`)).rows[0]!.id;
    const target = (
      await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'T' } } })
    ).json().data.id as string;
    const pre = (
      await app.inject({
        method: 'POST',
        url: '/v1/attachments',
        headers: h(ws),
        payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
      })
    ).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    return { ws, target, pre };
  };

  it('finalize retried N× with the same Idempotency-Key yields exactly one ready node + one audit', async () => {
    const { ws, pre } = await setup();
    const req = {
      method: 'POST' as const,
      url: `/v1/attachments/${pre.attachmentId}/finalize`,
      headers: { ...h(ws), 'idempotency-key': 'fin-k1' },
    };
    const r1 = await app.inject(req);
    const r2 = await app.inject(req);
    const r3 = await app.inject(req);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');

    const ready = await pool.query(
      `SELECT id FROM nodes WHERE workspace_id=$1 AND type='attachment' AND properties->>'status'='ready' AND deleted IS NULL`,
      [ws],
    );
    expect(ready.rowCount).toBe(1);
    const audits = await pool.query(
      `SELECT id FROM audit_log WHERE workspace_id=$1 AND action='attachment.finalized'`,
      [ws],
    );
    expect(audits.rowCount).toBe(1);
  });

  it('a plain re-call on an already-ready attachment stays exactly-once (no second effect)', async () => {
    const { ws, pre } = await setup();
    // No Idempotency-Key — relies on the natural ready-state idempotency.
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    const second = await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.status).toBe('ready');

    const audits = await pool.query(
      `SELECT id FROM audit_log WHERE workspace_id=$1 AND action='attachment.finalized'`,
      [ws],
    );
    expect(audits.rowCount).toBe(1);
  });
});

/**
 * INV-VIEW-IDEMPOTENT (045 FR-018, SC-008): a retried Save with the same Idempotency-Key produces
 * EXACTLY ONE `View` node. Saving a view is an unsafe write keyed by Idempotency-Key; a replay returns
 * the cached node and never creates a duplicate.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-VIEW-IDEMPOTENT: a retried view save creates one View node', () => {
  let pool: Pool;
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('VW') RETURNING id`)).rows[0]!.id;

  it('a replayed save with the same Idempotency-Key yields exactly one View node', async () => {
    const ws = await newWs();
    const headers = { 'x-account-id': 'a', 'x-workspace-id': ws, 'idempotency-key': 'save-1' };
    const payload = {
      type: 'View',
      properties: {
        name: 'My open epics',
        collection: 'epics',
        query: 'epics(filter: {status: "open"})',
        render: { renderer: 'kanban', options: { columns: 'status' } },
      },
    };

    const r1 = await app.inject({ method: 'POST', url: '/v1/nodes', headers, payload });
    const r2 = await app.inject({ method: 'POST', url: '/v1/nodes', headers, payload });

    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json().data.id).toBe(r2.json().data.id);

    const views = await pool.query(`SELECT id FROM nodes WHERE workspace_id=$1 AND type='View'`, [ws]);
    expect(views.rowCount).toBe(1);
  });

  it('distinct same-named saves each create a separate View node (name is a label)', async () => {
    const ws = await newWs();
    const mk = (key: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: { 'x-account-id': 'a', 'x-workspace-id': ws, 'idempotency-key': key },
        payload: { type: 'View', properties: { name: 'Dup', collection: 'tasks', query: 'tasks()', render: { renderer: 'table', options: {} } } },
      });
    const a = await mk('k-a');
    const b = await mk('k-b');
    expect(a.json().data.id).not.toBe(b.json().data.id);
    const views = await pool.query(`SELECT id FROM nodes WHERE workspace_id=$1 AND type='View'`, [ws]);
    expect(views.rowCount).toBe(2);
  });
});
