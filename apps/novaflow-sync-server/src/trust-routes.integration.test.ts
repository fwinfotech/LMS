import { computeHash } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * GET /v1/audit/head + /v1/audit/verify (042 US4): head-hash + count, verify ok/false(brokenAt),
 * cross-workspace isolation, machine-readable authz error (never 500), empty workspace.
 */
describe.skipIf(!hasTestDb)('trust routes (integration, 042 US4)', () => {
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

  const seed = async (ws: string, n: number): Promise<void> => {
    for (let i = 0; i < n; i += 1) {
      await app.inject({ method: 'POST', url: '/v1/nodes', headers: member(ws), payload: { type: 'Task', properties: { title: `t${i}` } } });
    }
  };

  it('/head returns the head-hash + entry count, /verify is ok on a clean chain', async () => {
    const ws = await newWs();
    await seed(ws, 4);
    const head = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: admin(ws) });
    expect(head.json().data.count).toBe(4);
    expect(typeof head.json().data.headHash).toBe('string');
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: admin(ws) });
    expect(verify.json().data).toEqual({ ok: true });
  });

  it('the published head-hash is re-derivable from the exported entry list (FR-020)', async () => {
    const ws = await newWs();
    await seed(ws, 3);
    const list = await app.inject({ method: 'GET', url: '/v1/audit', headers: admin(ws) });
    const head = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: admin(ws) });
    let prev: string | null = null;
    for (const e of list.json().data) {
      prev = computeHash(prev, {
        workspaceId: e.workspaceId,
        actorId: e.actorId,
        action: e.action,
        target: e.target,
        payload: e.payload,
        created: e.created,
      });
    }
    expect(prev).toBe(head.json().data.headHash);
  });

  it('/verify reports ok:false with brokenAt after a forged row', async () => {
    const ws = await newWs();
    await seed(ws, 3);
    // Forge: append a row directly with a bogus hash (out-of-band insert bypasses the service chain).
    const second = (await pool.query<{ seq: string }>(`SELECT seq FROM audit_log WHERE workspace_id=$1 ORDER BY seq ASC OFFSET 1 LIMIT 1`, [ws])).rows[0]!.seq;
    // Insert a NEW forged entry whose prev_hash does not match the true latest hash.
    await pool.query(
      `INSERT INTO audit_log (workspace_id, action, payload, prev_hash, hash) VALUES ($1,'forged','{}'::jsonb,'deadbeef','feedface')`,
      [ws],
    );
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: admin(ws) });
    expect(verify.json().data.ok).toBe(false);
    expect(typeof verify.json().data.brokenAt).toBe('number');
    expect(verify.json().data.brokenAt).toBeGreaterThanOrEqual(Number(second));
  });

  it("is workspace-isolated: A's head never validates B's chain (INV-3)", async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await seed(wsA, 2);
    await seed(wsB, 3);
    const headA = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: admin(wsA) });
    const headB = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: admin(wsB) });
    expect(headA.json().data.headHash).not.toBe(headB.json().data.headHash);
    expect(headA.json().data.count).toBe(2);
    expect(headB.json().data.count).toBe(3);
  });

  it('denies an unauthorized caller with a machine-readable error, never 500', async () => {
    const ws = await newWs();
    await seed(ws, 1);
    const head = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: member(ws) });
    expect(head.statusCode).toBe(403);
    expect(head.json().error.code).toBe('FORBIDDEN');
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: member(ws) });
    expect(verify.statusCode).toBe(403);
    expect(verify.json().error.code).toBe('FORBIDDEN');
  });

  it('an empty workspace is a trivially-verified empty chain', async () => {
    const ws = await newWs();
    const head = await app.inject({ method: 'GET', url: '/v1/audit/head', headers: admin(ws) });
    expect(head.json().data).toEqual({ headHash: null, count: 0 });
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: admin(ws) });
    expect(verify.json().data).toEqual({ ok: true });
  });
});
