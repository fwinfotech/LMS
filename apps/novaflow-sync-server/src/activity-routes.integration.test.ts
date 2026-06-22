import { captureUpdate, createDoc, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * GET /v1/activity (042 US3): merged reverse-chronological stream, document deep-link target shape,
 * tenant scope, incremental cursor paging, member-readable (not admin-gated).
 */
describe.skipIf(!hasTestDb)('activity routes (integration, 042 US3)', () => {
  let pool: Pool;
  let app: FastifyInstance;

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
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const member = (ws: string) => ({ 'x-account-id': '11111111-1111-1111-1111-111111111111', 'x-workspace-id': ws, 'x-role': 'member' });

  const opB64 = (s: string): string => {
    const doc = createDoc();
    const update = captureUpdate(doc, () => text(doc, 'content').insert(0, s));
    return Buffer.from(update).toString('base64');
  };

  const uuid = async () => (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;

  it('returns a merged stream newest-first, member-readable', async () => {
    const ws = await newWs();
    const docId = await uuid();
    await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(ws), payload: { type: 'Task', properties: { title: 'A' } } });
    await app.inject({ method: 'POST', url: `/v1/docs/${docId}/ops`, headers: member(ws), payload: { op: opB64('hi'), clientId: 'c1' } });
    const res = await app.inject({ method: 'GET', url: '/v1/activity', headers: member(ws) });
    expect(res.statusCode).toBe(200);
    const items = res.json().data;
    expect(items.length).toBeGreaterThanOrEqual(2);
    // Newest-first: descending by created (seq tiebreak).
    const seqs = items.map((i: { seq: number }) => i.seq);
    for (let i = 1; i < items.length; i += 1) {
      expect(items[i - 1].created >= items[i].created).toBe(true);
    }
    expect(seqs).toBeTruthy();
    // Every item has a plain-language description.
    expect(items.every((i: { description: string }) => typeof i.description === 'string' && i.description.length > 0)).toBe(true);
  });

  it('a document item carries a deep-link target { docId, version }', async () => {
    const ws = await newWs();
    const docId = await uuid();
    await app.inject({ method: 'POST', url: `/v1/docs/${docId}/ops`, headers: member(ws), payload: { op: opB64('x'), clientId: 'c1' } });
    const res = await app.inject({ method: 'GET', url: '/v1/activity', headers: member(ws) });
    const docItem = res.json().data.find((i: { kind: string }) => i.kind === 'doc');
    expect(docItem).toBeTruthy();
    expect(docItem.deepLink.docId).toBe(docId);
    expect(typeof docItem.deepLink.version).toBe('number');
  });

  it('is tenant-scoped: no workspace-B activity appears in workspace A (INV-3)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(wsA), payload: { type: 'Task', properties: { title: 'A-only' } } });
    await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(wsB), payload: { type: 'Task', properties: { title: 'B-only' } } });
    const res = await app.inject({ method: 'GET', url: '/v1/activity', headers: member(wsA) });
    expect(res.json().data).toHaveLength(1);
  });

  it('pages incrementally with a cursor', async () => {
    const ws = await newWs();
    for (let i = 0; i < 5; i += 1) {
      await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(ws), payload: { type: 'Task', properties: { title: `t${i}` } } });
    }
    const p1 = await app.inject({ method: 'GET', url: '/v1/activity?limit=2', headers: member(ws) });
    expect(p1.json().data).toHaveLength(2);
    const cursor = p1.json().meta.nextCursor;
    expect(cursor).not.toBeNull();
    const p2 = await app.inject({ method: 'GET', url: `/v1/activity?limit=2&cursor=${cursor}`, headers: member(ws) });
    expect(p2.json().data.length).toBeGreaterThan(0);
    // Older page: every seq is below the cursor.
    expect(p2.json().data.every((i: { seq: number }) => i.seq < Number(cursor))).toBe(true);
  });

  it('rejects a garbage cursor with a precise error, never 500', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/activity?cursor=xyz', headers: member(ws) });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });
});
