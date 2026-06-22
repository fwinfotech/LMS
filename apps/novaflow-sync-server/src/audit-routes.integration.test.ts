import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * GET /v1/audit (042 US2, INV-3): envelope + seq order, filters, cursor pagination, cross-workspace
 * isolation, machine-readable authz error (never 500), tampered cursor (never 500), empty workspace.
 */
describe.skipIf(!hasTestDb)('audit routes (integration, 042 US2)', () => {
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
  const admin = (ws: string) => ({ 'x-account-id': '11111111-1111-1111-1111-111111111111', 'x-workspace-id': ws, 'x-role': 'org_admin' });

  const seed = async (ws: string, n: number): Promise<string[]> => {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const r = await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(ws), payload: { type: 'Task', properties: { title: `t${i}` } } });
      ids.push(r.json().data.id as string);
    }
    return ids;
  };

  it('returns the {data, meta} envelope in seq order with all fields', async () => {
    const ws = await newWs();
    await seed(ws, 3);
    const res = await app.inject({ method: 'GET', url: '/v1/audit', headers: admin(ws) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.meta).toHaveProperty('nextCursor');
    expect(body.data).toHaveLength(3);
    const seqs = body.data.map((e: { seq: number }) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const first = body.data[0];
    for (const k of ['seq', 'id', 'workspaceId', 'actorId', 'action', 'target', 'payload', 'prevHash', 'hash', 'created']) {
      expect(first).toHaveProperty(k);
    }
  });

  it('honors actor/action/target filters', async () => {
    const ws = await newWs();
    const ids = await seed(ws, 2);
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${ids[0]}`, headers: member(ws) });
    const byAction = await app.inject({ method: 'GET', url: '/v1/audit?action=node.deleted', headers: admin(ws) });
    expect(byAction.json().data).toHaveLength(1);
    expect(byAction.json().data[0].action).toBe('node.deleted');
    const byTarget = await app.inject({ method: 'GET', url: `/v1/audit?target=${ids[1]}`, headers: admin(ws) });
    expect(byTarget.json().data.every((e: { target: string }) => e.target === ids[1])).toBe(true);
    const byActor = await app.inject({ method: 'GET', url: `/v1/audit?actor=11111111-1111-1111-1111-111111111111`, headers: admin(ws) });
    expect(byActor.json().data.length).toBeGreaterThan(0);
  });

  it('cursor-paginates with the next cursor in meta', async () => {
    const ws = await newWs();
    await seed(ws, 5);
    const p1 = await app.inject({ method: 'GET', url: '/v1/audit?limit=2', headers: admin(ws) });
    expect(p1.json().data).toHaveLength(2);
    const cursor = p1.json().meta.nextCursor;
    expect(cursor).not.toBeNull();
    const p2 = await app.inject({ method: 'GET', url: `/v1/audit?limit=2&cursor=${cursor}`, headers: admin(ws) });
    expect(p2.json().data).toHaveLength(2);
    expect(p2.json().data[0].seq).toBeGreaterThan(Number(cursor));
  });

  it('is workspace-isolated: B is never visible from A (INV-3)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await seed(wsA, 2);
    await seed(wsB, 3);
    const res = await app.inject({ method: 'GET', url: '/v1/audit', headers: admin(wsA) });
    expect(res.json().data).toHaveLength(2);
    expect(res.json().data.every((e: { workspaceId: string }) => e.workspaceId === wsA)).toBe(true);
  });

  it('denies a non-admin with a machine-readable code, never 500', async () => {
    const ws = await newWs();
    await seed(ws, 1);
    const res = await app.inject({ method: 'GET', url: '/v1/audit', headers: member(ws) });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('rejects a tampered/garbage cursor with a precise error, never 500', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/audit?cursor=not-a-number', headers: admin(ws) });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('returns an empty list with a valid envelope for an empty workspace', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'GET', url: '/v1/audit', headers: admin(ws) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
    expect(res.json().meta.nextCursor).toBeNull();
  });
});
