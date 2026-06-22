import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { assertPasswordSignInAllowed, passwordSignInAllowed, SsoError } from '@repo/sso';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { jwksKey, makeTestIdp, signIdToken, type TestIdp } from './sso-test-idp';

/**
 * Named SSO-BOUNDS invariant, part 2 (057, SC-002): an SSO-enforced workspace refuses a member's
 * password sign-in while a designated break-glass owner keeps password access; and the SSO-resolved
 * role is always EXACTLY the membership role (an IdP claim can never elevate it).
 */
describe('SSO-BOUNDS invariant (part 2): enforcement + role ceiling (SC-002)', () => {
  describe('enforcement decision (pure)', () => {
    it('SSO-enforced workspace refuses a member password sign-in', () => {
      expect(() => assertPasswordSignInAllowed({ enforced: true, isBreakGlassOwner: false })).toThrow(SsoError);
      expect(passwordSignInAllowed({ enforced: true, isBreakGlassOwner: false })).toBe(false);
    });
    it('break-glass owner keeps password access even when enforced', () => {
      expect(() => assertPasswordSignInAllowed({ enforced: true, isBreakGlassOwner: true })).not.toThrow();
      expect(passwordSignInAllowed({ enforced: true, isBreakGlassOwner: true })).toBe(true);
    });
    it('a non-enforced workspace always allows password (SSO never weakens password auth)', () => {
      expect(passwordSignInAllowed({ enforced: false, isBreakGlassOwner: false })).toBe(true);
    });
  });

  describe.skipIf(!hasTestDb)('SSO role is bounded by membership (end-to-end)', () => {
    let pool: Pool;
    let app: FastifyInstance;
    const idp = makeTestIdp() as TestIdp;
    const ISS = 'https://idp.example.com';
    const AUD = 'novaflow-client';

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

    it('an IdP role claim of org_owner cannot elevate the resolved role above the membership role', async () => {
      const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
      const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('m@x.com') RETURNING id`)).rows[0]!.id;
      const conn = (
        await pool.query<{ id: string }>(
          `INSERT INTO sso_connections(workspace_id, slug, kind, config) VALUES($1,'okta','oidc',$2::jsonb) RETURNING id`,
          [ws, JSON.stringify({ issuer: ISS, audience: AUD, jwks: [jwksKey(idp)] })],
        )
      ).rows[0]!.id;
      // The member is a plain `member` in workspace_members.
      await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'member')`, [ws, acct]);
      await pool.query(
        `INSERT INTO federated_identities(workspace_id, account_id, connection_id, issuer, subject) VALUES($1,$2,$3,$4,'msub')`,
        [ws, acct, conn, ISS],
      );

      // The assertion screams org_owner via a role/groups claim — it is ignored; membership wins.
      const idToken = signIdToken(idp, {
        iss: ISS,
        aud: AUD,
        sub: 'msub',
        email: 'm@x.com',
        role: 'org_owner',
        groups: ['workspace-admins'],
        exp: Math.floor(Date.now() / 1000) + 300,
        iat: Math.floor(Date.now() / 1000),
        jti: 'jti-elev',
      });
      const res = await app.inject({ method: 'POST', url: `/v1/auth/sso/${ws}/okta/callback`, payload: { id_token: idToken } });
      expect(res.statusCode).toBe(201);
      expect((res.json().data as { role: string }).role).toBe('member'); // NOT org_owner
    });
  });
});
