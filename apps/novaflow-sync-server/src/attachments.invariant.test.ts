import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { MemoryStorageAdapter } from '@repo/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INVARIANT INV-ONE-EDGE-PER-ATTACHMENT (FR-004, US3 scenario 4): each attachment node has exactly one
 * `attached_to` edge; removing one attachment leaves sibling attachments — and the identical bytes
 * attached to another entity — intact, and writes exactly one append-only audit entry.
 *
 * INVARIANT INV-BYTES-NOT-IN-API (FR-002, SC-001): no attachment route accepts or returns a file body;
 * presign/finalize/download carry metadata + signed URLs only — file bytes flow client↔store directly.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-ONE-EDGE-PER-ATTACHMENT + INV-BYTES-NOT-IN-API', () => {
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

  const attachReady = async (ws: string, target: string, name = 'a.txt') => {
    const pre = (
      await app.inject({
        method: 'POST',
        url: '/v1/attachments',
        headers: h(ws),
        payload: { targetId: target, filename: name, contentType: 'text/plain', declaredSize: 3 },
      })
    ).json().data as { attachmentId: string; uploadUrl: string; storageKey: string };
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    await app.inject({ method: 'POST', url: `/v1/attachments/${pre.attachmentId}/finalize`, headers: h(ws) });
    return pre.attachmentId;
  };

  it('exactly one attached_to edge per attachment after presign', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const att = await attachReady(ws, target);
    const edges = await pool.query(
      `SELECT id FROM edges WHERE workspace_id=$1 AND from_id=$2 AND type='attached_to' AND deleted IS NULL`,
      [ws, att],
    );
    expect(edges.rowCount).toBe(1);
  });

  it('removing one attachment preserves the sibling and the identical bytes on a second entity', async () => {
    const ws = await newWs();
    const task = await mkTask(ws, 'task');
    const doc = await mkTask(ws, 'doc');
    const a1 = await attachReady(ws, task, 'one');
    const a2 = await attachReady(ws, task, 'two');
    // The "same content attached to a second entity" — a separate attachment node on `doc`.
    const onDoc = await attachReady(ws, doc, 'one-copy');

    const remove = await app.inject({ method: 'DELETE', url: `/v1/attachments/${a1}`, headers: h(ws) });
    expect(remove.statusCode).toBe(204);

    // The sibling on `task` survives.
    const taskList = (await app.inject({ method: 'GET', url: `/v1/nodes/${task}/attachments`, headers: h(ws) })).json().data as Array<{ id: string }>;
    expect(taskList.map((a) => a.id)).toEqual([a2]);

    // The attachment on `doc` and its bytes are untouched.
    const docList = (await app.inject({ method: 'GET', url: `/v1/nodes/${doc}/attachments`, headers: h(ws) })).json().data as Array<{ id: string }>;
    expect(docList.map((a) => a.id)).toEqual([onDoc]);
    const docKey = (await pool.query<{ k: string }>(`SELECT properties->>'storageKey' k FROM nodes WHERE id=$1`, [onDoc])).rows[0]!.k;
    expect(storage.has(docKey)).toBe(true);
  });

  it('removal writes exactly one append-only attachment.removed audit entry (FR-016, SC-006)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const att = await attachReady(ws, target);
    await app.inject({ method: 'DELETE', url: `/v1/attachments/${att}`, headers: h(ws) });
    const audits = await pool.query(
      `SELECT id FROM audit_log WHERE workspace_id=$1 AND action='attachment.removed' AND target=$2`,
      [ws, att],
    );
    expect(audits.rowCount).toBe(1);
  });

  it('no attachment route accepts or returns a file body (presign/finalize/download carry only URLs)', async () => {
    const ws = await newWs();
    const target = await mkTask(ws);
    const pre = (
      await app.inject({
        method: 'POST',
        url: '/v1/attachments',
        headers: h(ws),
        payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3 },
      })
    ).json().data as Record<string, unknown>;
    // The presign response carries a URL + metadata, NEVER bytes.
    expect(pre).toHaveProperty('uploadUrl');
    expect(pre).not.toHaveProperty('bytes');
    expect(pre).not.toHaveProperty('body');
    expect(pre).not.toHaveProperty('content');

    // A smuggled "bytes" field has NO effect: the API never reads/stores a body. The created pending
    // attachment carries only the declared metadata, and no object is stored until the client PUTs
    // directly to the signed URL (which this request did not do) — so finalize finds no bytes.
    const withBody = await app.inject({
      method: 'POST',
      url: '/v1/attachments',
      headers: h(ws),
      payload: { targetId: target, filename: 'a.txt', contentType: 'text/plain', declaredSize: 3, bytes: 'AAAA' },
    });
    const smuggled = withBody.json().data as { attachmentId: string };
    const fin = await app.inject({ method: 'POST', url: `/v1/attachments/${smuggled.attachmentId}/finalize`, headers: h(ws) });
    // No bytes were uploaded via the signed URL, so finalize cannot succeed — the smuggled body did
    // nothing. (Bytes only ever reach the store via the direct PUT, never via the API, FR-002.)
    expect(fin.statusCode).toBe(409);
    expect(fin.json().error.code).toBe('INVALID_STATE_TRANSITION');

    // Static guarantee: the handlers source file never reads or writes a raw request/response body.
    const src = readFileSync(join(__dirname, 'routes-attachments.ts'), 'utf8');
    expect(src).not.toMatch(/req\.raw|\.pipe\(|Buffer\.from\(req|reply\.send\(.*Buffer/);
  });
});
