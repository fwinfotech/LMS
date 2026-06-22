import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import {
  type HeadObjectResult,
  MemoryStorageAdapter,
  type PresignDownloadInput,
  type PresignUploadInput,
  type SignedUrl,
  type StoragePort,
  StorageUnavailableError,
} from '@repo/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { runReaperOnce } from './attachment-reaper';

/**
 * Endpoint integration tests (T021, T033, T043): the full presign → (simulated direct-PUT) → finalize →
 * download → list → remove lifecycle over a real DB, plus the foreseeable error paths (oversize,
 * disallowed type, store-down, target-deleted-mid-upload, removal when bytes already gone) and the
 * reaper. Skips cleanly without TEST_DATABASE_URL.
 */
describe.skipIf(!hasTestDb)('attachment routes (integration)', () => {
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
  const h = (ws: string) => ({ 'x-account-id': 'u1', 'x-workspace-id': ws, 'x-role': 'member' });

  const mkTask = (ws: string, title = 'T') =>
    app
      .inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title } } })
      .then((r) => r.json().data.id as string);

  const presign = (ws: string, target: string, over: Partial<{ filename: string; contentType: string; declaredSize: number }> = {}) =>
    app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: h(ws),
      payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3, ...over },
    });

  it('presign → direct-PUT → finalize → list happy path (Acc 1–4)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string; status: string };
    expect(pre.status).toBe('pending');

    // Simulated direct PUT (the API never sees the bytes).
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');

    const fin = (await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) })).json().data as { status: string; storedSize: number; checksum: string };
    expect(fin.status).toBe('ready');
    expect(fin.storedSize).toBe(3);
    expect(fin.checksum).toBeTruthy();

    const list = (await app.inject({ method: 'GET', url: `/v1/nodes/${target}/attachments`, headers: h(ws) })).json().data as Array<{ id: string; filename: string; status: string }>;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: pre.attachmentId, filename: 'a.txt', status: 'ready' });
  });

  it('oversize at presign → QUOTA_EXCEEDED, no node (FR-007, SC-007)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const res = await presign(ws, target, { declaredSize: 100 * 1024 * 1024 });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('QUOTA_EXCEEDED');
    expect((await pool.query(`SELECT count(*)::int n FROM nodes WHERE type='attachment'`)).rows[0]).toMatchObject({ n: 0 });
  });

  it('disallowed type at presign → VALIDATION_FAILED, no node (FR-007)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const res = await presign(ws, target, { contentType: 'application/x-msdownload' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('finalize when the target task was deleted mid-upload → graceful error, no orphan ready', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    // Delete the target before finalize (the edge endpoint disappears).
    await pool.query(`UPDATE edges SET deleted = now() WHERE from_id=$1 AND type='attached_to'`, [pre.attachmentId]);
    const res = await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    expect(res.statusCode).toBe(404);
    const ready = await pool.query(`SELECT id FROM nodes WHERE id=$1 AND properties->>'status'='ready'`, [pre.attachmentId]);
    expect(ready.rowCount).toBe(0);
  });

  it('store-unavailable on finalize → typed 503, never 500, no ready node', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    // A store that presigns fine but throws on head (an outage during finalize).
    const flaky: StoragePort = {
      presignUpload: (i: PresignUploadInput): Promise<SignedUrl> => Promise.resolve({ url: `mem://upload/${i.key}`, expiresAt: Date.now() + 60_000 }),
      presignDownload: (_i: PresignDownloadInput): Promise<SignedUrl> => Promise.resolve({ url: 'x', expiresAt: 0 }),
      headObject: (_k: string): Promise<HeadObjectResult | null> => Promise.reject(new StorageUnavailableError('down')),
      deleteObject: (_k: string): Promise<void> => Promise.resolve(),
    };
    const flakyApp = buildApp({ pool, storage: flaky, enableReaper: false });
    await flakyApp.ready();
    const pre = (
      await flakyApp.inject({
        method: 'POST',
        url: '/v1/attachments',
        headers: h(ws),
        payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
      })
    ).json().data as { attachmentId: string };
    const res = await flakyApp.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('STORAGE_UNAVAILABLE');
    const ready = await pool.query(`SELECT id FROM nodes WHERE id=$1 AND properties->>'status'='ready'`, [pre.attachmentId]);
    expect(ready.rowCount).toBe(0);
    await flakyApp.close();
  });

  it('download-url returns a short-lived URL for a ready attachment + writes download.issued (US2)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });

    const dl = await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/download-url`, headers: h(ws) });
    expect(dl.statusCode).toBe(200);
    expect(dl.json().data.url).toContain('mem://download/');
    expect(dl.json().data.expiresAt).toBeGreaterThan(0);

    const audit = await pool.query(`SELECT id FROM audit_log WHERE workspace_id=$1 AND action='download.issued'`, [ws]);
    expect(audit.rowCount).toBe(1);
  });

  it('download-url for a pending attachment → not-available code (Acc 3)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string };
    const dl = await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/download-url`, headers: h(ws) });
    expect(dl.statusCode).toBe(409);
    expect(dl.json().error.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('list excludes pending + removed; remove detaches+soft-deletes+deletes object+audits (US3)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const ready = (await presign(ws, target, { filename: 'ready.txt' })).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(ready.uploadUrl, ready.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${ready.attachmentId}/finalize`, headers: h(ws) });
    // A pending one (never finalized) is excluded from listings.
    await presign(ws, target, { filename: 'pending.txt' });

    let list = (await app.inject({ method: 'GET', url: `/v1/nodes/${target}/attachments`, headers: h(ws) })).json().data as Array<{ id: string }>;
    expect(list.map((a) => a.id)).toEqual([ready.attachmentId]);

    const rem = await app.inject({ method: 'DELETE', url: `/v1/attachments/${ready.attachmentId}`, headers: h(ws) });
    expect(rem.statusCode).toBe(204);
    expect(storage.has(ready.storageKey)).toBe(false);

    list = (await app.inject({ method: 'GET', url: `/v1/nodes/${target}/attachments`, headers: h(ws) })).json().data as Array<{ id: string }>;
    expect(list).toHaveLength(0);
    const audit = await pool.query(`SELECT id FROM audit_log WHERE workspace_id=$1 AND action='attachment.removed'`, [ws]);
    expect(audit.rowCount).toBe(1);
  });

  it('removal succeeds even when the object is already absent (edge case)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    await storage.deleteObject(pre.storageKey); // bytes already gone
    const rem = await app.inject({ method: 'DELETE', url: `/v1/attachments/${pre.attachmentId}`, headers: h(ws) });
    expect(rem.statusCode).toBe(204);
  });

  it('the reaper hides + reaps an abandoned pending upload (SC-005)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (await presign(ws, target)).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    // Backdate the pending node beyond the upload TTL.
    await pool.query(`UPDATE nodes SET created = now() - interval '1 hour' WHERE id=$1`, [pre.attachmentId]);

    const reaped = await runReaperOnce({ pool, storage, uploadTtlSec: 15 * 60 });
    expect(reaped).toBe(1);
    // The reaped node is soft-deleted and its object gone.
    const node = await pool.query(`SELECT deleted FROM nodes WHERE id=$1`, [pre.attachmentId]);
    expect(node.rows[0]!.deleted).not.toBeNull();
    expect(storage.has(pre.storageKey)).toBe(false);
    // It never surfaces in a listing.
    const list = (await app.inject({ method: 'GET', url: `/v1/nodes/${target}/attachments`, headers: h(ws) })).json().data as unknown[];
    expect(list).toHaveLength(0);
  });
});
