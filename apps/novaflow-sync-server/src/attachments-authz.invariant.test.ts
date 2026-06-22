import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { MemoryStorageAdapter } from '@repo/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INVARIANT INV-FILE-AUTHZ (Art. III, FR-014, SC-003): guests cannot upload; a member without modify
 * rights on the target cannot upload; a principal without read on the linked entity cannot download; a
 * non-owner member without an elevated role cannot remove another member's attachment; the uploader and
 * admin/owner can. Client-supplied role never decides access (the server resolves it from membership /
 * the dev-header seam).
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-FILE-AUTHZ', () => {
  let pool: Pool;
  let app: FastifyInstance;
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

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const h = (ws: string, account: string, role = 'member') => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const mkTask = (ws: string, account: string, role = 'member') =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, account, role), payload: { type: 'Task', properties: { title: 'T' } } })
      .then((r) => r.json().data.id as string);

  const presign = (ws: string, account: string, target: string, role = 'member') =>
    app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: h(ws, account, role),
      payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
    });

  const attachReady = async (ws: string, account: string, target: string) => {
    const pre = (await presign(ws, account, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws, account, 'member') });
    return pre.attachmentId;
  };

  it('a guest cannot upload and creates no node (Acc 5 / SC-003)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws, 'owner', 'member');
    const before = (await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='attachment'`)).rows[0] as { n: number };
    const res = await presign(ws, 'g1', target, 'guest');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    const after = (await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='attachment'`)).rows[0] as { n: number };
    expect(after.n).toBe(before.n);
  });

  it('a member without modify rights on the target is rejected', async () => {
    const ws = await newWs();
    const target = await mkTask(ws, 'owner', 'member'); // owned by 'owner'
    const res = await presign(ws, 'stranger', target, 'member'); // a different member
    expect(res.statusCode).toBe(403);
  });

  it('a principal without read on the linked entity cannot download (SC-003)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws, 'owner', 'member');
    const att = await attachReady(ws, 'owner', target);
    // A guest (no read scope) cannot get a download URL.
    const res = await app.inject({ method: 'POST', url: `/v1/attachments/${att}/download-url`, headers: h(ws, 'g1', 'guest') });
    expect(res.statusCode).toBe(403);
  });

  it('a non-owner member cannot remove another member attachment; uploader + admin can (Acc 3)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws, 'owner', 'member');
    const att = await attachReady(ws, 'owner', target);

    // A different member cannot remove it.
    const stranger = await app.inject({ method: 'DELETE', url: `/v1/attachments/${att}`, headers: h(ws, 'stranger', 'member') });
    expect(stranger.statusCode).toBe(403);

    // An admin CAN remove it.
    const admin = await app.inject({ method: 'DELETE', url: `/v1/attachments/${att}`, headers: h(ws, 'admin', 'org_admin') });
    expect(admin.statusCode).toBe(204);
  });

  it('the uploader can remove their own attachment', async () => {
    const ws = await newWs();
    const target = await mkTask(ws, 'owner', 'member');
    const att = await attachReady(ws, 'owner', target);
    const res = await app.inject({ method: 'DELETE', url: `/v1/attachments/${att}`, headers: h(ws, 'owner', 'member') });
    expect(res.statusCode).toBe(204);
  });
});
