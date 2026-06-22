import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { jwksKey, makeTestIdp, signIdToken, signSamlResponse, type TestIdp } from './sso-test-idp';

/**
 * 057 US1 (FR-002/FR-005, SC-001/SC-013): SSO callback happy paths (SAML + OIDC) resolve a real
 * Principal through the seam with the membership role, and forged/expired/replayed/no-membership
 * assertions are rejected with a typed auth error and no session (never a 500).
 */
describe.skipIf(!hasTestDb)('SSO routes (US1)', () => {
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

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newAccount = async (email: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;

  const oidcConn = async (ws: string, slug = 'okta') =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO sso_connections(workspace_id, slug, kind, config) VALUES($1,$2,'oidc',$3::jsonb) RETURNING id`,
        [ws, slug, JSON.stringify({ issuer: ISS, audience: AUD, jwks: [jwksKey(idp)] })],
      )
    ).rows[0]!.id;
  const samlConn = async (ws: string, slug = 'entra') =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO sso_connections(workspace_id, slug, kind, config) VALUES($1,$2,'saml',$3::jsonb) RETURNING id`,
        [ws, slug, JSON.stringify({ issuer: ISS, audience: AUD, certificatePem: idp.certificatePem })],
      )
    ).rows[0]!.id;

  const linkIdentity = async (ws: string, connId: string, acct: string, subject: string) =>
    pool.query(
      `INSERT INTO federated_identities(workspace_id, account_id, connection_id, issuer, subject) VALUES($1,$2,$3,$4,$5)`,
      [ws, acct, connId, ISS, subject],
    );
  const addMember = async (ws: string, acct: string, role = 'member') =>
    pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, acct, role]);

  const oidcClaims = (sub: string, over: Record<string, unknown> = {}) => ({
    iss: ISS,
    aud: AUD,
    sub,
    email: `${sub}@x.com`,
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    jti: `jwt-${sub}-${Math.random()}`,
    ...over,
  });

  it('OIDC happy path: validates the id_token and signs in with the membership role', async () => {
    const ws = await newWs();
    const conn = await oidcConn(ws);
    const acct = await newAccount('alice@x.com');
    await addMember(ws, acct, 'member');
    await linkIdentity(ws, conn, acct, 'alice-sub');

    const res = await app.inject({
      method: 'POST',
      url: `/v1/auth/sso/${ws}/okta/callback`,
      payload: { id_token: signIdToken(idp, oidcClaims('alice-sub')) },
    });
    expect(res.statusCode).toBe(201);
    const data = res.json().data as { token: string; role: string; accountId: string };
    expect(data.role).toBe('member');
    expect(data.accountId).toBe(acct);

    // The minted session resolves a real principal through the normal seam.
    const me = await app.inject({ method: 'GET', url: '/v1/health', headers: { authorization: `Bearer ${data.token}`, 'x-workspace-id': ws } });
    expect(me.statusCode).toBe(200);
  });

  it('SAML happy path: validates the signed response and signs in', async () => {
    const ws = await newWs();
    const conn = await samlConn(ws);
    const acct = await newAccount('bob@x.com');
    await addMember(ws, acct, 'member');
    await linkIdentity(ws, conn, acct, 'bob-sub');

    const res = await app.inject({
      method: 'POST',
      url: `/v1/auth/sso/${ws}/entra/callback`,
      payload: { SAMLResponse: signSamlResponse(idp, { issuer: ISS, audience: AUD, nameId: 'bob-sub' }) },
    });
    expect(res.statusCode).toBe(201);
    expect((res.json().data as { role: string }).role).toBe('member');
  });

  it('rejects a forged id_token with a 401 typed error and no session', async () => {
    const ws = await newWs();
    await oidcConn(ws);
    const forged = makeTestIdp();
    const res = await app.inject({
      method: 'POST',
      url: `/v1/auth/sso/${ws}/okta/callback`,
      payload: { id_token: signIdToken(forged, oidcClaims('alice-sub')) },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an expired id_token (401, never 500)', async () => {
    const ws = await newWs();
    await oidcConn(ws);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/auth/sso/${ws}/okta/callback`,
      payload: { id_token: signIdToken(idp, oidcClaims('alice-sub', { exp: Math.floor(Date.now() / 1000) - 1000 })) },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a replayed assertion (same jti) — no second session', async () => {
    const ws = await newWs();
    const conn = await oidcConn(ws);
    const acct = await newAccount('carol@x.com');
    await addMember(ws, acct, 'member');
    await linkIdentity(ws, conn, acct, 'carol-sub');
    const token = signIdToken(idp, oidcClaims('carol-sub', { jti: 'fixed-jti' }));

    const first = await app.inject({ method: 'POST', url: `/v1/auth/sso/${ws}/okta/callback`, payload: { id_token: token } });
    expect(first.statusCode).toBe(201);
    const second = await app.inject({ method: 'POST', url: `/v1/auth/sso/${ws}/okta/callback`, payload: { id_token: token } });
    expect(second.statusCode).toBe(401);
    expect(second.json().error.details?.reason).toBe('replayed');
  });

  it('refuses an identity with no membership (401, JIT off by default)', async () => {
    const ws = await newWs();
    await oidcConn(ws);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/auth/sso/${ws}/okta/callback`,
      payload: { id_token: signIdToken(idp, oidcClaims('nobody-sub')) },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.details?.reason).toBe('no_membership');
  });

  it('a missing assertion is a typed 422, not a 500', async () => {
    const ws = await newWs();
    await oidcConn(ws);
    const res = await app.inject({ method: 'POST', url: `/v1/auth/sso/${ws}/okta/callback`, payload: {} });
    expect(res.statusCode).toBe(422);
  });
});
