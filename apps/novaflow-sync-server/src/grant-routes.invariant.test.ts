import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * AUTHZ-TRUST-SPINE at the route boundary (056): privilege-escalation grants are refused, cross-workspace
 * grants are refused, revocation takes effect on the next request, and the preview self/other guard holds.
 * This is the adversarial red-team suite for the risky slice (authorization + idempotency + append-only).
 */
describe.skipIf(!hasTestDb)('AUTHZ-TRUST-SPINE: grant routes (invariant)', () => {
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

  const newWs = async (name = 'W') =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name]))
      .rows[0]!.id;

  const hdr = (ws: string, account: string, role = 'member') => ({
    'x-account-id': account,
    'x-workspace-id': ws,
    'x-role': role,
  });

  /** Create a node and return its id, as `account`. */
  const mkNode = async (ws: string, account: string, title: string, role = 'member') => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: hdr(ws, account, role),
      payload: { type: 'Task', properties: { title } },
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.id as string;
  };

  /** Create a subject "person" node whose id we then use as a principal account id. */
  const mkSubject = async (ws: string, admin: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: hdr(ws, admin, 'org_admin'),
      payload: { type: 'Person', properties: { name: 'subject' } },
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.id as string;
  };

  it('escalation refused: a grantor cannot confer above their own effective level (FR-012, SC-007)', async () => {
    const ws = await newWs();
    // memberA owns N (effective level = admin via ownership), so A *can* grant. But a plain member C who
    // holds only read on N cannot grant write — the no-escalation guard refuses.
    const n = await mkNode(ws, 'memberA', 'N');
    const subject = await mkSubject(ws, 'memberA');

    // A holds admin on N (owner) → can grant write.
    const okGrant = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${n}/grants`,
      headers: hdr(ws, 'memberA'),
      payload: { subject, level: 'write' },
    });
    expect(okGrant.statusCode).toBe(201);

    // memberC holds only role-default read on N → cannot grant write (escalation).
    const escalate = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${n}/grants`,
      headers: hdr(ws, 'memberC'),
      payload: { subject, level: 'write' },
    });
    expect(escalate.statusCode).toBe(403);
    expect(escalate.json().error.code).toBe('FORBIDDEN');
  });

  it('grantor-downgrade: a write-grantor cannot issue admin (FR-012 boundary)', async () => {
    const ws = await newWs();
    const admin = 'adminA';
    const n = await mkNode(ws, admin, 'N', 'org_admin');
    const grantor = await mkSubject(ws, admin); // a person who will be granted write

    // Admin grants `grantor` write on N.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/nodes/${n}/grants`,
          headers: hdr(ws, admin, 'org_admin'),
          payload: { subject: grantor, level: 'write' },
        })
      ).statusCode,
    ).toBe(201);

    // Acting AS that grantor (member role, account = grantor id), they hold write → can grant read/write,
    // never admin.
    const subject2 = await mkSubject(ws, admin);
    const canWrite = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${n}/grants`,
      headers: hdr(ws, grantor),
      payload: { subject: subject2, level: 'write' },
    });
    expect(canWrite.statusCode).toBe(201);

    const cannotAdmin = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${n}/grants`,
      headers: hdr(ws, grantor),
      payload: { subject: subject2, level: 'admin' },
    });
    expect(cannotAdmin.statusCode).toBe(403);
  });

  it('cross-workspace refused: subject/target in another workspace cannot be granted (FR-013, SC-006)', async () => {
    const wsA = await newWs('A');
    const wsB = await newWs('B');
    const nA = await mkNode(wsA, 'adminA', 'NA', 'org_admin');
    const subjectB = await mkSubject(wsB, 'adminB');

    // Grant from a subject that does not exist in wsA (it lives in wsB) → NOT_FOUND (workspace-scoped).
    const res = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${nA}/grants`,
      headers: hdr(wsA, 'adminA', 'org_admin'),
      payload: { subject: subjectB, level: 'read' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');

    // Granting on a target that lives in wsB while acting in wsA → the target is not found in wsA.
    const nB = await mkNode(wsB, 'adminB', 'NB', 'org_admin');
    const res2 = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${nB}/grants`,
      headers: hdr(wsA, 'adminA', 'org_admin'),
      payload: { subject: await mkSubject(wsA, 'adminA'), level: 'read' },
    });
    expect(res2.statusCode).toBe(404);
  });

  it('revocation timing: a revoked grant is gone on the NEXT request (Acceptance 2.4)', async () => {
    const ws = await newWs();
    const n = await mkNode(ws, 'adminA', 'N', 'org_admin');
    const subject = await mkSubject(ws, 'adminA');

    const grant = await app.inject({
      method: 'POST',
      url: `/v1/nodes/${n}/grants`,
      headers: hdr(ws, 'adminA', 'org_admin'),
      payload: { subject, level: 'write' },
    });
    const grantId = grant.json().data.id as string;

    // Acting as `subject` (a member), the write grant unlocks the PATCH.
    const before = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${n}`,
      headers: hdr(ws, subject),
      payload: { properties: { title: 'edited via grant' } },
    });
    expect(before.statusCode).toBe(200);

    // Revoke, then the very next PATCH is forbidden.
    const revoke = await app.inject({
      method: 'DELETE',
      url: `/v1/nodes/${n}/grants/${grantId}`,
      headers: hdr(ws, 'adminA', 'org_admin'),
    });
    expect(revoke.statusCode).toBe(204);

    const after = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${n}`,
      headers: hdr(ws, subject),
      payload: { properties: { title: 'no longer allowed' } },
    });
    expect(after.statusCode).toBe(403);
  });

  it('backfill-default: a creatorless node is admin-only at the route (FR-006)', async () => {
    const ws = await newWs();
    // Insert a node directly with NO created_by (pre-existing data).
    const id = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties) VALUES ($1,'Task','{"title":"orphan"}'::jsonb) RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;

    const memberPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${id}`,
      headers: hdr(ws, 'anyMember'),
      payload: { properties: { title: 'taken over' } },
    });
    expect(memberPatch.statusCode).toBe(403);

    const adminPatch = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${id}`,
      headers: hdr(ws, 'anAdmin', 'org_admin'),
      payload: { properties: { title: 'admin edit' } },
    });
    expect(adminPatch.statusCode).toBe(200);
  });

  // --- US4 preview self/other guard (FR-024/FR-025) ---
  it('preview self/other guard: a member may preview only themselves; an admin may preview anyone', async () => {
    const ws = await newWs();
    const n = await mkNode(ws, 'memberA', 'N');

    // memberA previews self on N → 200.
    const self = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${n}/effective-permission`,
      headers: hdr(ws, 'memberA'),
    });
    expect(self.statusCode).toBe(200);
    expect(self.json().data.level).toBe('admin'); // owner

    // memberB previews ANOTHER principal (memberA) → 403.
    const other = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${n}/effective-permission?subject=memberA`,
      headers: hdr(ws, 'memberB'),
    });
    expect(other.statusCode).toBe(403);

    // an org_admin previews any principal → 200.
    const adminView = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${n}/effective-permission?subject=memberA`,
      headers: hdr(ws, 'theAdmin', 'org_admin'),
    });
    expect(adminView.statusCode).toBe(200);
    expect(adminView.json().data.level).toBe('admin');
  });

  // --- CRITICAL: the generic edge route must NOT be a back-door for grant edges (FR-012/SC-007) ---
  // A plain member must not be able to self-grant admin by POSTing a `granted_access` edge through the
  // generic POST /v1/edges surface, bypassing the dedicated grant route's no-escalation gate. The
  // effective-permission engine trusts ANY live granted_access edge, so creating one through the generic
  // route would defeat AUTHZ-TRUST-SPINE entirely.
  it('no grant back-door: POST /v1/edges cannot create a granted_access edge (FR-012, SC-007, AUTHZ-TRUST-SPINE)', async () => {
    const ws = await newWs();
    // The victim node N is owned by adminA; the attacker (a plain member) does NOT own it.
    const n = await mkNode(ws, 'adminA', 'N', 'org_admin');
    // The attacker creates a Person node P and acts as that subject id.
    const attacker = await mkSubject(ws, 'adminA');

    // EXPLOIT ATTEMPT: forge a granted_access edge P --admin--> N via the generic edge route. This is
    // authorized only for edge:create (member-allowed) and historically passed straight to linkNodes.
    const forged = await app.inject({
      method: 'POST',
      url: '/v1/edges',
      headers: hdr(ws, attacker),
      payload: {
        from: attacker,
        to: n,
        type: 'granted_access',
        properties: { level: 'admin', grantor: attacker },
      },
    });
    // The forge must be refused with a typed envelope (never created, never a 500).
    expect(forged.statusCode).toBe(403);
    expect(forged.json().error.code).toBe('FORBIDDEN');

    // PROOF the escalation did not take effect: acting as the attacker, the effective level on N is NOT
    // admin (no forged grant applies), so the privileged operations remain forbidden.
    const preview = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${n}/effective-permission`,
      headers: hdr(ws, attacker),
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data.level).not.toBe('admin');

    // And a DELETE of the node the attacker does not own is still refused.
    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/nodes/${n}`,
      headers: hdr(ws, attacker),
    });
    expect(del.statusCode).toBe(403);
  });

  it('generic edge route still creates ordinary edges (no regression)', async () => {
    const ws = await newWs();
    const a = await mkNode(ws, 'memberA', 'A');
    const b = await mkNode(ws, 'memberA', 'B');
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/edges',
      headers: hdr(ws, 'memberA'),
      payload: { from: a, to: b, type: 'depends_on' },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.type).toBe('depends_on');
  });

  it('preview cross-workspace target refused (FR-025, SC-006)', async () => {
    const wsA = await newWs('A');
    const wsB = await newWs('B');
    const nB = await mkNode(wsB, 'adminB', 'NB', 'org_admin');
    // Viewer in wsA asks about a target that lives in wsB → the node is not found in wsA (no leak).
    const res = await app.inject({
      method: 'GET',
      url: `/v1/nodes/${nB}/effective-permission`,
      headers: hdr(wsA, 'memberA'),
    });
    expect(res.statusCode).toBe(404);
  });
});
