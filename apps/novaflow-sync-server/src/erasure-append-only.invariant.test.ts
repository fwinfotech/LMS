import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * Named ERASURE invariant, part 2 (057, SC-007/SC-008): erasure NEVER relies on a destructive history
 * mutation — the append-only DB triggers reject any UPDATE/DELETE of `audit_log` / `crdt_ops`, and
 * after a real erasure the chain still verifies ok:true with the original history rows intact.
 */
describe.skipIf(!hasTestDb)('ERASURE-APPEND-ONLY invariant (SC-007/SC-008)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, devHeaders: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  it('the append-only triggers reject an UPDATE/DELETE of audit_log (erasure can never mutate history)', async () => {
    const ws = await newWs();
    const audit = new AuditService(pool);
    await audit.append({ workspaceId: ws, actorId: 'subject-A', action: 'node.created', target: 'n1', payload: { id: 'n1' } });

    // Any attempt to scrub PII by UPDATE/DELETE of a history row is rejected by the DB (restrict_violation).
    await expect(
      pool.query(`UPDATE audit_log SET payload = '{}'::jsonb WHERE workspace_id = $1`, [ws]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(pool.query(`DELETE FROM audit_log WHERE workspace_id = $1`, [ws])).rejects.toMatchObject({ code: '23001' });

    // The chain is therefore untouched and still verifies.
    expect((await audit.verify(ws)).ok).toBe(true);
  });

  it('after a full erasure flow, history rows are intact (0 deleted) and verify() is ok:true', async () => {
    const ws = await newWs();
    const audit = new AuditService(pool);
    // Seed subject + prior history.
    const subjectId = '66666666-6666-6666-6666-666666666666';
    await pool.query(`INSERT INTO nodes(id, workspace_id, type, properties) VALUES($1,$2,'Person',$3::jsonb)`, [
      subjectId,
      ws,
      JSON.stringify({ name: 'Alice', email: 'a@x.com' }),
    ]);
    await pool.query(`INSERT INTO subject_keys(workspace_id, subject_id, wrapped_key) VALUES($1,$2,'wrapped:k')`, [ws, subjectId]);
    await audit.append({ workspaceId: ws, actorId: subjectId, action: 'comment.created', target: 'c1', payload: { id: 'c1' } });
    const before = await audit.list(ws);

    // Owner-driven erasure through the route.
    const owner = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('o@x.com') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'org_owner')`, [ws, owner]);
    const { PgSessionStore } = await import('@repo/auth');
    const token = (await new PgSessionStore(pool).issue(owner, 60_000)).token;
    const res = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/erasures`,
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws },
      payload: { subjectId, confirm: true },
    });
    expect(res.statusCode).toBe(201);

    const after = await audit.list(ws);
    // Zero history rows deleted; the originals are byte-for-byte identical (only new markers appended).
    expect(after.length).toBeGreaterThan(before.length);
    for (let i = 0; i < before.length; i += 1) {
      expect(after[i]!.hash).toBe(before[i]!.hash);
    }
    expect((await audit.verify(ws)).ok).toBe(true);
    // A pseudonymisation marker was appended (the hash-preserving sanitisation path).
    expect(after.some((e) => e.action === 'subject.pseudonymized' && e.target === subjectId)).toBe(true);
  });
});
