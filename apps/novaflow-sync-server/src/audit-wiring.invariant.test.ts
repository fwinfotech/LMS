import { captureUpdate, createDoc, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-1 (atomic exactly-once audit) + INV-2 (linear tamper-evident chain), 042 US1.
 *
 * - Every successful mutation across all six routes appends EXACTLY ONE chained entry.
 * - A rejected (authz/validation) mutation appends NONE.
 * - A failed append rolls back its mutation (no committed mutation without its entry).
 * - Concurrent appends in one workspace stay linear and verify() → ok: true.
 * - UPDATE/DELETE on an audit_log row raises restrict_violation (append-only, Art. V).
 * - A retried idempotent create yields one node AND one audit entry (Art. VI).
 */
describe.skipIf(!hasTestDb)('audit wiring invariants (042 INV-1/INV-2)', () => {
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
  const acct = '11111111-1111-1111-1111-111111111111';
  const h = (ws: string, role = 'member') => ({
    'x-account-id': acct,
    'x-workspace-id': ws,
    'x-role': role,
  });

  const auditRows = async (ws: string) =>
    (
      await pool.query<{ seq: string; action: string; actor_id: string | null; prev_hash: string | null; hash: string }>(
        `SELECT seq, action, actor_id, prev_hash, hash FROM audit_log WHERE workspace_id = $1 ORDER BY seq ASC`,
        [ws],
      )
    ).rows;

  const opB64 = (build: (t: ReturnType<typeof text>) => void): string => {
    const doc = createDoc();
    const update = captureUpdate(doc, () => build(text(doc, 'content')));
    return Buffer.from(update).toString('base64');
  };

  it('appends exactly one chained entry per successful mutation across all six routes', async () => {
    const ws = await newWs();
    const create = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'A' } } });
    const id = create.json().data.id as string;
    const b = (await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'B' } } })).json().data.id as string;
    const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    await app.inject({ method: 'PATCH', url: `/v1/nodes/${id}`, headers: h(ws), payload: { properties: { status: 'done' } } });
    await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: id, to: b, type: 'depends_on' } });
    await app.inject({ method: 'POST', url: `/v1/docs/${docId}/ops`, headers: h(ws), payload: { op: opB64((t) => t.insert(0, 'hi')), clientId: 'c1' } });
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${b}`, headers: h(ws) });
    // restore the doc to version 1
    await app.inject({ method: 'POST', url: `/v1/docs/${docId}/restore`, headers: h(ws), payload: { version: 1, clientId: 'c1' } });

    const rows = await auditRows(ws);
    const actions = rows.map((r) => r.action);
    expect(actions).toContain('node.created');
    expect(actions).toContain('node.updated');
    expect(actions).toContain('node.deleted');
    expect(actions).toContain('edge.created');
    expect(actions).toContain('doc.op.committed');
    expect(actions).toContain('doc.restored');
    // 2 creates + 1 update + 1 edge + 1 op + 1 delete + 1 restore = 7 entries.
    expect(rows).toHaveLength(7);
    // The recorded actor is the server-resolved principal, never a client value (FR-004).
    expect(rows.every((r) => r.actor_id === acct)).toBe(true);

    // INV-2: strictly linear chain — genesis prev_hash null, each prev_hash = previous hash.
    expect(rows[0]!.prev_hash).toBeNull();
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    }
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: h(ws, 'org_admin') });
    expect(verify.json().data).toEqual({ ok: true });
  });

  it('appends NO entry for a rejected mutation (authz denied)', async () => {
    const ws = await newWs();
    // a guest cannot create a node → 403, and nothing is appended.
    const res = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws, 'guest'), payload: { type: 'Task' } });
    expect(res.statusCode).toBe(403);
    expect(await auditRows(ws)).toHaveLength(0);
  });

  it('appends NO entry for a rejected mutation (validation failed edge endpoints missing)', async () => {
    const ws = await newWs();
    const res = await app.inject({ method: 'POST', url: '/v1/edges', headers: h(ws), payload: { from: '00000000-0000-0000-0000-000000000001', to: '00000000-0000-0000-0000-000000000002', type: 'depends_on' } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await auditRows(ws)).toHaveLength(0);
  });

  it('rolls back the mutation when the audit append fails (no committed mutation without its entry)', async () => {
    const ws = await newWs();
    // Force the audit append to fail by dropping the NOT-NULL hash via a broken trigger? Instead,
    // simulate failure by making the audit INSERT violate a constraint: insert a row that will collide.
    // Simpler deterministic approach: temporarily break the audit_log insert by adding a CHECK that
    // rejects a specific action, drive that action, and assert the node was rolled back.
    await pool.query(`ALTER TABLE audit_log ADD CONSTRAINT no_poison CHECK (action <> 'node.created')`);
    try {
      const before = (await pool.query<{ n: string }>(`SELECT count(*)::text n FROM nodes WHERE workspace_id=$1`, [ws])).rows[0]!.n;
      const res = await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'X' } } });
      expect(res.statusCode).toBeGreaterThanOrEqual(400); // append failed → 500-class, but mutation rolled back
      const after = (await pool.query<{ n: string }>(`SELECT count(*)::text n FROM nodes WHERE workspace_id=$1`, [ws])).rows[0]!.n;
      expect(after).toBe(before); // the node create was rolled back with its failed append
      expect(await auditRows(ws)).toHaveLength(0);
    } finally {
      await pool.query(`ALTER TABLE audit_log DROP CONSTRAINT no_poison`);
    }
  });

  it('keeps the chain linear under concurrent mutations in one workspace (verify ok)', async () => {
    const ws = await newWs();
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: `n${i}` } } }),
      ),
    );
    const rows = await auditRows(ws);
    expect(rows).toHaveLength(12);
    // No two entries share a prev_hash (strictly linear).
    const prevs = rows.map((r) => r.prev_hash).filter((p): p is string => p !== null);
    expect(new Set(prevs).size).toBe(prevs.length);
    const verify = await app.inject({ method: 'GET', url: '/v1/audit/verify', headers: h(ws, 'org_admin') });
    expect(verify.json().data.ok).toBe(true);
  });

  it('rejects UPDATE/DELETE on an audit_log row (append-only, Art. V)', async () => {
    const ws = await newWs();
    await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 'A' } } });
    await expect(pool.query(`UPDATE audit_log SET action='tampered' WHERE workspace_id=$1`, [ws])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM audit_log WHERE workspace_id=$1`, [ws])).rejects.toThrow(/append-only/);
  });

  it('a retried idempotent create yields one node AND one audit entry (Art. VI)', async () => {
    const ws = await newWs();
    const key = 'idem-key-1';
    const headers = { ...h(ws), 'idempotency-key': key, 'content-type': 'application/json' };
    const first = await app.inject({ method: 'POST', url: '/v1/nodes', headers, payload: { type: 'Task', properties: { title: 'Once' } } });
    const second = await app.inject({ method: 'POST', url: '/v1/nodes', headers, payload: { type: 'Task', properties: { title: 'Once' } } });
    expect(first.json().data.id).toBe(second.json().data.id);
    const nodes = (await pool.query<{ n: string }>(`SELECT count(*)::text n FROM nodes WHERE workspace_id=$1`, [ws])).rows[0]!.n;
    expect(Number(nodes)).toBe(1);
    expect(await auditRows(ws)).toHaveLength(1);
  });
});
