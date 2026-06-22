import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * US4 — member management & invitations. List/role-change/remove/invite/accept with role gates,
 * last-owner protection (INV-LAST-OWNER), and single-use email-bound invites. A plain member is 403
 * on every management action.
 */
describe.skipIf(!hasTestDb)('MEMBERS routes (US4)', () => {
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

  const newWs = async (name: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name])).rows[0]!.id;
  const newAccount = async (email: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
  const addMember = async (ws: string, acct: string, role: string) =>
    pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [ws, acct, role]);
  const tokenFor = async (acct: string): Promise<string> => {
    const { PgSessionStore } = await import('@repo/auth');
    return (await new PgSessionStore(pool).issue(acct, 60_000)).token;
  };
  const h = (ws: string, token: string) => ({ authorization: `Bearer ${token}`, 'x-workspace-id': ws });

  it('org_admin lists members of A (and 0 from B); a plain member is 403 (FR-020/FR-026)', async () => {
    const a = await newWs('A');
    const b = await newWs('B');
    const admin = await newAccount('admin@test.dev');
    const m1 = await newAccount('m1@test.dev');
    const stranger = await newAccount('stranger@test.dev');
    await addMember(a, admin, 'org_admin');
    await addMember(a, m1, 'member');
    await addMember(b, stranger, 'org_owner');
    const adminTok = await tokenFor(admin);

    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${a}/members`, headers: h(a, adminTok) });
    expect(list.statusCode).toBe(200);
    const members = list.json().data as Array<{ accountId: string }>;
    expect(members.map((x) => x.accountId).sort()).toEqual([admin, m1].sort());
    expect(members.some((x) => x.accountId === stranger)).toBe(false);

    // A plain member cannot list (member:manage required).
    const memberTok = await tokenFor(m1);
    const denied = await app.inject({ method: 'GET', url: `/v1/workspaces/${a}/members`, headers: h(a, memberTok) });
    expect(denied.statusCode).toBe(403);
  });

  it('role change at/below authority succeeds; above is 403 (FR-021)', async () => {
    const a = await newWs('A');
    const admin = await newAccount('admin@test.dev');
    const target = await newAccount('t@test.dev');
    await addMember(a, admin, 'org_admin');
    await addMember(a, target, 'member');
    const adminTok = await tokenFor(admin);

    // admin can promote member → org_admin (at own authority).
    const ok = await app.inject({ method: 'PATCH', url: `/v1/workspaces/${a}/members/${target}`, headers: h(a, adminTok), payload: { role: 'org_admin' } });
    expect(ok.statusCode).toBe(200);

    // admin CANNOT assign org_owner (above own authority).
    const above = await app.inject({ method: 'PATCH', url: `/v1/workspaces/${a}/members/${target}`, headers: h(a, adminTok), payload: { role: 'org_owner' } });
    expect(above.statusCode).toBe(403);
  });

  it('remove ends membership: the target can no longer resolve a principal (FR-022)', async () => {
    const a = await newWs('A');
    const owner = await newAccount('owner@test.dev');
    const victim = await newAccount('v@test.dev');
    await addMember(a, owner, 'org_owner');
    await addMember(a, victim, 'member');
    const ownerTok = await tokenFor(owner);
    const victimTok = await tokenFor(victim);

    // Victim can resolve before removal.
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me', headers: h(a, victimTok) })).statusCode).toBe(200);

    const removed = await app.inject({ method: 'DELETE', url: `/v1/workspaces/${a}/members/${victim}`, headers: h(a, ownerTok) });
    expect(removed.statusCode).toBe(204);

    // After removal: no membership → no principal → 401.
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me', headers: h(a, victimTok) })).statusCode).toBe(401);
  });

  it('INV-LAST-OWNER: removing/demoting the last org_owner is refused (FR-025)', async () => {
    const a = await newWs('A');
    const owner = await newAccount('soleowner@test.dev');
    await addMember(a, owner, 'org_owner');
    const ownerTok = await tokenFor(owner);

    const demote = await app.inject({ method: 'PATCH', url: `/v1/workspaces/${a}/members/${owner}`, headers: h(a, ownerTok), payload: { role: 'member' } });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error.code).toBe('CONFLICT');

    const remove = await app.inject({ method: 'DELETE', url: `/v1/workspaces/${a}/members/${owner}`, headers: h(a, ownerTok) });
    expect(remove.statusCode).toBe(409);

    // With a SECOND owner present, demoting one is allowed.
    const owner2 = await newAccount('owner2@test.dev');
    await addMember(a, owner2, 'org_owner');
    const ok = await app.inject({ method: 'PATCH', url: `/v1/workspaces/${a}/members/${owner2}`, headers: h(a, ownerTok), payload: { role: 'org_admin' } });
    expect(ok.statusCode).toBe(200);
  });

  it('invite → accept creates exactly one membership; re-accept is a no-op (FR-023/FR-024, SC-010)', async () => {
    const a = await newWs('A');
    const owner = await newAccount('owner@test.dev');
    await addMember(a, owner, 'org_owner');
    const ownerTok = await tokenFor(owner);

    const invite = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${a}/invites`,
      headers: h(a, ownerTok),
      payload: { email: 'NewPerson@test.dev', role: 'member' },
    });
    expect(invite.statusCode).toBe(201);
    const inviteToken = invite.json().data.token as string;

    const accept = await app.inject({ method: 'POST', url: `/v1/invites/${inviteToken}/accept`, payload: { email: 'newperson@test.dev' } });
    expect(accept.statusCode).toBe(200);
    const newAccountId = accept.json().data.accountId as string;

    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`,
      [a, newAccountId],
    );
    expect(Number(rows[0]!.n)).toBe(1);

    // Re-accepting the same (now consumed) token is a CONFLICT — single-use.
    const reAccept = await app.inject({ method: 'POST', url: `/v1/invites/${inviteToken}/accept`, payload: { email: 'newperson@test.dev' } });
    expect(reAccept.statusCode).toBe(409);
  });

  it('an invite cannot be bound to a different email (INV-SINGLE-USE-INVITE)', async () => {
    const a = await newWs('A');
    const owner = await newAccount('owner@test.dev');
    await addMember(a, owner, 'org_owner');
    const ownerTok = await tokenFor(owner);
    const invite = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${a}/invites`,
      headers: h(a, ownerTok),
      payload: { email: 'invited@test.dev', role: 'member' },
    });
    const inviteToken = invite.json().data.token as string;
    const wrong = await app.inject({ method: 'POST', url: `/v1/invites/${inviteToken}/accept`, payload: { email: 'attacker@evil.com' } });
    expect(wrong.statusCode).toBe(422);
  });

  it('a plain member is 403 on role-change, remove, and invite (FR-026, SC-007)', async () => {
    const a = await newWs('A');
    const owner = await newAccount('owner@test.dev');
    const member = await newAccount('member@test.dev');
    await addMember(a, owner, 'org_owner');
    await addMember(a, member, 'member');
    const memberTok = await tokenFor(member);

    expect((await app.inject({ method: 'PATCH', url: `/v1/workspaces/${a}/members/${owner}`, headers: h(a, memberTok), payload: { role: 'member' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/v1/workspaces/${a}/members/${owner}`, headers: h(a, memberTok) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/workspaces/${a}/invites`, headers: h(a, memberTok), payload: { email: 'x@y.co', role: 'member' } })).statusCode).toBe(403);
  });
});
