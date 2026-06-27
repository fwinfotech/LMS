import { randomUUID } from 'node:crypto';

import type { SessionStore } from '@repo/auth';
import { createPool, type Pool } from '@repo/novaflow-database';
import { PgMembershipRepository } from '@repo/permissions/pg';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { resolvePrincipal } from './resolve-principal';

/**
 * Safety invariants for the 075 LMS unified-login bridge: a user who logged in through LMS can reach the
 * NovaFlow workspace surface via the LMS token + a workspace link, BUT:
 *  - NO-ESCALATION: the workspace role is the membership role, NEVER the LMS token's role claim.
 *  - NO-LINK / NOT-A-MEMBER: without a link, or without membership in the selected workspace, no principal.
 *  - FAIL-CLOSED: a forged/expired token resolves nothing.
 */
const SECRET = 'test-lms-access-secret-0123456789';
const hasDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasDb)('INVARIANT lms-bridge-auth (075 workspace)', () => {
  let pool: Pool;
  const noSessions = { verify: async () => null } as unknown as SessionStore;
  let deps: { pool: Pool; sessions: SessionStore; memberships: PgMembershipRepository; devHeaders: boolean };

  beforeAll(() => {
    vi.stubEnv('JWT_ACCESS_SECRET', SECRET);
    pool = createPool(process.env.TEST_DATABASE_URL!);
    deps = { pool, sessions: noSessions, memberships: new PgMembershipRepository(pool), devHeaders: false };
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.end();
  });

  const signLms = (accountId: string, tenantId: string, role: string) =>
    jwt.sign({ tenantId, role }, SECRET, { subject: accountId, expiresIn: '15m' });

  // Unique ids/emails so leaked rows (novaflow tables aren't in the LMS truncate set) never interfere.
  const seed = async (opts: { link: boolean; member: boolean; memberRole?: string }) => {
    const tenantId = randomUUID();
    const lmsAccountId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    await pool.query(`INSERT INTO public.accounts(id, tenant_id, email, password_hash, updated_at) VALUES ($1,$2,$3,'x', now())`, [
      lmsAccountId,
      tenantId,
      email,
    ]);
    const novaAccountId = randomUUID();
    await pool.query(`INSERT INTO novaflow.accounts(id, email, display_name) VALUES ($1,$2,$3)`, [novaAccountId, email, email]);
    const workspaceId = (await pool.query<{ id: string }>(`INSERT INTO novaflow.workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
    if (opts.link) {
      await pool.query(
        `INSERT INTO public.product_account_link(id, tenant_id, account_id, provider, provider_account_id) VALUES ($1,$2,$3,'workspace',$4)`,
        [randomUUID(), tenantId, lmsAccountId, novaAccountId],
      );
    }
    if (opts.member) {
      await pool.query(`INSERT INTO novaflow.workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [
        workspaceId,
        novaAccountId,
        opts.memberRole ?? 'member',
      ]);
    }
    return { tenantId, lmsAccountId, novaAccountId, workspaceId };
  };

  const req = (token: string, workspaceId: string) => ({ headers: { authorization: `Bearer ${token}`, 'x-workspace-id': workspaceId } });

  it('NO-ESCALATION: an LMS token claiming role org_owner resolves the MEMBERSHIP role (member), never the token role', async () => {
    const s = await seed({ link: true, member: true, memberRole: 'member' });
    const p = await resolvePrincipal(req(signLms(s.lmsAccountId, s.tenantId, 'org_owner'), s.workspaceId), deps);
    expect(p).not.toBeNull();
    expect(p!.accountId).toBe(s.novaAccountId);
    expect(p!.workspaceId).toBe(s.workspaceId);
    expect(p!.role).toBe('member'); // NOT org_owner — the LMS token's role is ignored
  });

  it('NO-LINK: an LMS token with no workspace link resolves no principal', async () => {
    const s = await seed({ link: false, member: true });
    expect(await resolvePrincipal(req(signLms(s.lmsAccountId, s.tenantId, 'member'), s.workspaceId), deps)).toBeNull();
  });

  it('NOT-A-MEMBER: linked but not a member of the selected workspace resolves no principal', async () => {
    const s = await seed({ link: true, member: false });
    expect(await resolvePrincipal(req(signLms(s.lmsAccountId, s.tenantId, 'member'), s.workspaceId), deps)).toBeNull();
  });

  it('FAIL-CLOSED: a token signed with a different secret resolves no principal', async () => {
    const s = await seed({ link: true, member: true });
    const forged = jwt.sign({ tenantId: s.tenantId, role: 'org_owner' }, 'wrong-secret', { subject: s.lmsAccountId, expiresIn: '15m' });
    expect(await resolvePrincipal(req(forged, s.workspaceId), deps)).toBeNull();
  });
});
