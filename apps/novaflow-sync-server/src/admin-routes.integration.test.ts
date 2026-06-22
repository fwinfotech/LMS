import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { mintScimToken, verifyScimToken } from '@repo/scim';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 057 US7 (FR-038/FR-039/FR-041, SC-012): the Admin Console backing routes. Session revoke → revoked
 * session 401s next request; SSO/SCIM connection GET/PATCH + rotate token; non-admin denied typed.
 */
describe.skipIf(!hasTestDb)('Admin routes (US7)', () => {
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

  it('admin lists + revokes a session; the revoked session 401s on its next request', async () => {
    const ws = await newWs();
    const admin = await newAccount('admin@x.com', 'org_admin', ws);
    const member = await newAccount('member@x.com', 'member', ws);
    const adminTok = await tokenFor(admin);
    const memberTok = await tokenFor(member);

    // The member's session works.
    const before = await app.inject({ method: 'GET', url: '/v1/health', headers: h(ws, memberTok) });
    expect(before.statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/admin/sessions`, headers: h(ws, adminTok) });
    expect(list.statusCode).toBe(200);
    const sessions = list.json().data as Array<{ id: string; accountId: string }>;
    const memberSession = sessions.find((s) => s.accountId === member)!;
    expect(memberSession).toBeDefined();

    const revoke = await app.inject({ method: 'DELETE', url: `/v1/workspaces/${ws}/admin/sessions/${memberSession.id}`, headers: h(ws, adminTok) });
    expect(revoke.statusCode).toBe(200);

    // The revoked session resolves no principal — a protected route now 401s.
    const after = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/members`, headers: h(ws, memberTok) });
    expect(after.statusCode).toBe(401);
  });

  it('rotate SCIM token returns a new working token once + invalidates the old (FR-039/FR-046)', async () => {
    const ws = await newWs();
    const admin = await newAccount('admin@x.com', 'org_admin', ws);
    const adminTok = await tokenFor(admin);
    const original = mintScimToken();
    const conn = (
      await pool.query<{ id: string }>(`INSERT INTO scim_connections(workspace_id, name, token_digest) VALUES($1,'okta',$2) RETURNING id`, [ws, original.digest])
    ).rows[0]!.id;

    const rotate = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/admin/scim-connections/${conn}/rotate-token`, headers: h(ws, adminTok) });
    expect(rotate.statusCode).toBe(201);
    const rotated = rotate.json().data as { token: string };
    // The new token is shown once + matches the stored digest; the old one no longer matches.
    const stored = (await pool.query<{ token_digest: string }>(`SELECT token_digest FROM scim_connections WHERE id=$1`, [conn])).rows[0]!.token_digest;
    expect(verifyScimToken(rotated.token, stored)).toBe(true);
    expect(verifyScimToken(original.token, stored)).toBe(false);
  });

  it('SSO/SCIM connection GET never returns secrets; PATCH toggles enforcement; non-admin denied', async () => {
    const ws = await newWs();
    const admin = await newAccount('admin@x.com', 'org_admin', ws);
    const member = await newAccount('member@x.com', 'member', ws);
    const adminTok = await tokenFor(admin);
    const memberTok = await tokenFor(member);
    const conn = (
      await pool.query<{ id: string }>(
        `INSERT INTO sso_connections(workspace_id, slug, kind, config, secret_enc) VALUES($1,'okta','oidc','{}'::jsonb,'SECRET') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;

    const list = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/admin/sso-connections`, headers: h(ws, adminTok) });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json().data)).not.toContain('SECRET'); // FR-046

    const patch = await app.inject({
      method: 'PATCH',
      url: `/v1/workspaces/${ws}/admin/sso-connections/${conn}`,
      headers: h(ws, adminTok),
      payload: { enforced: true },
    });
    expect(patch.statusCode).toBe(200);
    expect((await pool.query<{ enforced: boolean }>(`SELECT enforced FROM sso_connections WHERE id=$1`, [conn])).rows[0]!.enforced).toBe(true);

    // A plain member is denied every privileged action.
    const denied = await app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/admin/sso-connections`, headers: h(ws, memberTok) });
    expect(denied.statusCode).toBe(403);
  });
});
