import { randomUUID } from 'node:crypto';

import { mintApiKey, type SessionStore } from '@repo/auth';
import { createPool, type Pool } from '@repo/novaflow-database';
import { PgMembershipRepository } from '@repo/permissions/pg';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { resolvePrincipal, workspaceNativeFallbackEnabled } from './resolve-principal';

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

  // --- 086 cutover flag (AUTH_WORKSPACE_NATIVE_FALLBACK) -----------------------------------------------
  const depsWith = (sessions: SessionStore) => ({ pool, sessions, memberships: new PgMembershipRepository(pool), devHeaders: false });
  const sessionStub = (token: string, accountId: string): SessionStore =>
    ({ verify: async (t: string) => (t === token ? { accountId } : null) }) as unknown as SessionStore;

  it('CUTOVER (095) workspaceNativeFallbackEnabled(): OFF by default in production, ON in dev/test; explicit wins', () => {
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
    expect(workspaceNativeFallbackEnabled()).toBe(true); // explicit on (the reversible escape hatch)
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '0');
    expect(workspaceNativeFallbackEnabled()).toBe(false); // explicit off anywhere
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', ''); // unset → NODE_ENV-driven default
    vi.stubEnv('NODE_ENV', 'production');
    expect(workspaceNativeFallbackEnabled()).toBe(false); // CUTOVER: LMS-only by default in production
    vi.stubEnv('NODE_ENV', 'test');
    expect(workspaceNativeFallbackEnabled()).toBe(true); // dev/test keep native auth (suite stays green)
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
  });

  it('CUTOVER (095): in production with no flag set, native session is retired but the LMS bridge resolves', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', ''); // unset → production default OFF (LMS-only)
    const s = await seed({ link: true, member: true, memberRole: 'member' });
    const deps2 = depsWith(sessionStub('native-tok', s.novaAccountId));
    expect(await resolvePrincipal(req('native-tok', s.workspaceId), deps2)).toBeNull(); // native retired in prod
    const p = await resolvePrincipal(req(signLms(s.lmsAccountId, s.tenantId, 'org_owner'), s.workspaceId), deps2);
    expect(p?.role).toBe('member'); // the LMS token still authenticates
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
  });

  it('CUTOVER default (flag ON): a native workspace session resolves a principal', async () => {
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
    const s = await seed({ link: false, member: true, memberRole: 'member' });
    const p = await resolvePrincipal(req('native-tok', s.workspaceId), depsWith(sessionStub('native-tok', s.novaAccountId)));
    expect(p).not.toBeNull();
    expect(p!.accountId).toBe(s.novaAccountId);
    expect(p!.role).toBe('member');
  });

  it('CUTOVER (flag=0): native session is RETIRED (no principal); the LMS bridge still resolves', async () => {
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '0');
    const s = await seed({ link: true, member: true, memberRole: 'member' });
    const deps2 = depsWith(sessionStub('native-tok', s.novaAccountId));
    // a would-be-valid native session bearer no longer resolves
    expect(await resolvePrincipal(req('native-tok', s.workspaceId), deps2)).toBeNull();
    // the LMS token (+link+membership) is unaffected by the flag
    const p = await resolvePrincipal(req(signLms(s.lmsAccountId, s.tenantId, 'org_owner'), s.workspaceId), deps2);
    expect(p).not.toBeNull();
    expect(p!.role).toBe('member');
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
  });

  it('CARVE-OUT (flag=0): an nfk_ api-key still authenticates — machine credential, NOT gated by the flag', async () => {
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '0');
    const key = mintApiKey();
    const wsId = (await pool.query<{ id: string }>(`INSERT INTO novaflow.workspaces(name) VALUES('K') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO novaflow.nodes(workspace_id, type, properties) VALUES ($1,'ApiKey',$2::jsonb)`, [
      wsId,
      JSON.stringify({ prefix: key.prefix, digest: key.digest, role: 'member', scopes: [], accountId: randomUUID() }),
    ]);
    const p = await resolvePrincipal({ headers: { authorization: `Bearer ${key.plaintext}` } }, depsWith(noSessions));
    expect(p).not.toBeNull();
    expect(p!.workspaceId).toBe(wsId);
    expect(p!.role).toBe('member');
    vi.stubEnv('AUTH_WORKSPACE_NATIVE_FALLBACK', '1');
  });
});
