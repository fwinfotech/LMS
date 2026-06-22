import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 057 US3 + US4 (FR-016–FR-026, SC-006/SC-007, SC-013): DSAR export contents + per-workspace scope +
 * auth; erasure renders the subject unreadable, the audit chain still verifies, double-erase is an
 * idempotent no-op, erasure under hold is refused, cross-workspace + unauthorized are typed errors.
 */
describe.skipIf(!hasTestDb)('DSAR + Erasure routes (US3/US4)', () => {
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
  const newAccount = async (email: string, role: string, ws: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };
  const tokenFor = async (acct: string): Promise<string> => {
    const { PgSessionStore } = await import('@repo/auth');
    return (await new PgSessionStore(pool).issue(acct, 60_000)).token;
  };
  const h = (ws: string, token: string) => ({ authorization: `Bearer ${token}`, 'x-workspace-id': ws });

  const seedSubject = async (ws: string, subjectId: string) => {
    // The subject's person node + an authored node + an encrypted subject key.
    await pool.query(
      `INSERT INTO nodes(id, workspace_id, type, properties) VALUES($1,$2,'Person',$3::jsonb)`,
      [subjectId, ws, JSON.stringify({ name: 'Alice Subject', email: 'alice@x.com' })],
    );
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties, created_by) VALUES($1,'Task',$2::jsonb,$3)`,
      [ws, JSON.stringify({ title: 'Alice secret task' }), subjectId],
    );
    await pool.query(`INSERT INTO subject_keys(workspace_id, subject_id, wrapped_key) VALUES($1,$2,'wrapped:abc')`, [ws, subjectId]);
  };

  it('DSAR export returns the bounded subgraph + manifest; export is audited; non-admin denied', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const member = await newAccount('member@x.com', 'member', ws);
    const subjectId = '11111111-1111-1111-1111-111111111111';
    await seedSubject(ws, subjectId);
    await newAccount('x', 'member', ws); // unrelated

    const ownerTok = await tokenFor(owner);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/dsar/exports`,
      headers: h(ws, ownerTok),
      payload: { subjectId },
    });
    expect(res.statusCode).toBe(201);
    const data = res.json().data as { export: { person: { name: string } | null; authoredNodes: unknown[]; manifest: { categories: string[] } } };
    expect(data.export.person?.name).toBe('Alice Subject');
    expect(data.export.authoredNodes).toHaveLength(1);
    expect(data.export.manifest.categories).toContain('person');

    // The export was audited (the fact, no PII payload).
    const audit = new AuditService(pool);
    const entries = await audit.list(ws);
    expect(entries.some((e) => e.action === 'dsar.export' && e.target === subjectId)).toBe(true);

    // A plain member is denied (dsar:export is org_admin+).
    const memberTok = await tokenFor(member);
    const denied = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/dsar/exports`, headers: h(ws, memberTok), payload: { subjectId } });
    expect(denied.statusCode).toBe(403);
  });

  it('erasure renders the subject unreadable AND the chain still verifies; double-erase is a no-op', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const subjectId = '22222222-2222-2222-2222-222222222222';
    await seedSubject(ws, subjectId);
    // Seed prior audit history naming the subject.
    const audit = new AuditService(pool);
    await audit.append({ workspaceId: ws, actorId: subjectId, action: 'node.created', target: 'task-x' });

    const ownerTok = await tokenFor(owner);
    const erase = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/erasures`,
      headers: h(ws, ownerTok),
      payload: { subjectId, confirm: true },
    });
    expect(erase.statusCode).toBe(201);
    expect((erase.json().data as { status: string }).status).toBe('erased');

    // The key is shredded.
    const key = await pool.query<{ shredded: boolean; wrapped_key: string | null }>(
      `SELECT shredded, wrapped_key FROM subject_keys WHERE workspace_id=$1 AND subject_id=$2`,
      [ws, subjectId],
    );
    expect(key.rows[0]!.shredded).toBe(true);
    expect(key.rows[0]!.wrapped_key).toBeNull();

    // The person node no longer contains the name (pseudonymised).
    const person = await pool.query<{ props: Record<string, unknown> }>(`SELECT properties AS props FROM nodes WHERE id=$1`, [subjectId]);
    expect(JSON.stringify(person.rows[0]!.props)).not.toContain('Alice Subject');

    // The append-only chain still verifies ok:true (no history row deleted/updated).
    expect((await audit.verify(ws)).ok).toBe(true);

    // Double-erase is an idempotent no-op success.
    const second = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/erasures`,
      headers: h(ws, ownerTok),
      payload: { subjectId, confirm: true },
    });
    expect(second.statusCode).toBe(200);
    expect((second.json().data as { status: string }).status).toBe('noop');
  });

  it('erasure without confirm is a typed 422, never a 500', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const subjectId = '33333333-3333-3333-3333-333333333333';
    await seedSubject(ws, subjectId);
    const ownerTok = await tokenFor(owner);
    const res = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/erasures`, headers: h(ws, ownerTok), payload: { subjectId, confirm: false } });
    expect(res.statusCode).toBe(422);
  });

  it('erasure under an active legal hold is refused citing the hold (409, never 500)', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const subjectId = '44444444-4444-4444-4444-444444444444';
    await seedSubject(ws, subjectId);
    // Place a subject-scoped hold directly.
    await pool.query(
      `INSERT INTO legal_holds(workspace_id, name, subject_id, reason, placed_by) VALUES($1,'H',$2,'case','legal')`,
      [ws, subjectId],
    );
    const ownerTok = await tokenFor(owner);
    const res = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/erasures`, headers: h(ws, ownerTok), payload: { subjectId, confirm: true } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details?.reason).toBe('legal_hold');
  });

  it('a non-owner cannot erase (data:erase is org_owner+)', async () => {
    const ws = await newWs();
    const admin = await newAccount('admin@x.com', 'org_admin', ws);
    const subjectId = '55555555-5555-5555-5555-555555555555';
    await seedSubject(ws, subjectId);
    const adminTok = await tokenFor(admin);
    const res = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/erasures`, headers: h(ws, adminTok), payload: { subjectId, confirm: true } });
    expect(res.statusCode).toBe(403);
  });
});
