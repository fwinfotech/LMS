import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * US1 — real login replaces the role-picker. Register → login (session) → me → logout; uniform
 * failure for wrong-secret AND unknown-email (FR-003); rate-limit 429 on repeated failures (FR-008);
 * no route 500s on bad input (SC-009).
 */
describe.skipIf(!hasTestDb)('AUTH routes (US1)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    // Dev headers OFF: this suite exercises the real session path exclusively.
    app = buildApp({ pool, devHeaders: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const register = (email: string, secret: string) =>
    app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email, secret } });
  const login = (email: string, secret: string) =>
    app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, secret } });

  it('register → login → me (attributed) → logout → reuse rejected 401', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
    const reg = await register('user@test.dev', 'sup3r-secret');
    expect(reg.statusCode).toBe(201);
    const accountId = reg.json().data.accountId as string;
    // Make the account a member so a principal can resolve in this workspace.
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [ws, accountId]);

    const lg = await login('user@test.dev', 'sup3r-secret');
    expect(lg.statusCode).toBe(200);
    const token = lg.json().data.token as string;
    expect(token).toBeTruthy();

    const me = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.accountId).toBe(accountId);
    expect(me.json().data.role).toBe('member');
    expect(me.json().meta).toBeDefined();

    const logout = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);

    const after = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws },
    });
    expect(after.statusCode).toBe(401);
  });

  it('wrong-secret and unknown-email return the SAME uniform error and no session (FR-003)', async () => {
    await register('known@test.dev', 'rightpassword');
    const wrong = await login('known@test.dev', 'wrongpassword');
    const unknown = await login('nobody@test.dev', 'whatever123');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('UNAUTHORIZED');
    expect(unknown.json().error.code).toBe('UNAUTHORIZED');
    expect(wrong.json().error.message).toBe(unknown.json().error.message);
    expect(wrong.json().data).toBeUndefined();
    expect(unknown.json().data).toBeUndefined();
  });

  it('repeated failures trip rate-limit 429 (FR-008)', async () => {
    await register('target@test.dev', 'correct-pass');
    let last = 0;
    // default threshold 5 → the 6th+ attempt is limited.
    for (let i = 0; i < 7; i += 1) {
      last = (await login('target@test.dev', 'bad-guess-x')).statusCode;
    }
    expect(last).toBe(429);
  });

  it('me without a session is 401 (no principal, INV-HEADER-NO-PRINCIPAL under prod config)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { 'x-account-id': 'forged', 'x-workspace-id': 'forged', 'x-role': 'org_owner' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('bad input never 500s — malformed register/login → VALIDATION_FAILED (SC-009)', async () => {
    const badReg = await app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email: 'x' } });
    expect(badReg.statusCode).toBe(422);
    expect(badReg.json().error.code).toBe('VALIDATION_FAILED');
    const badLogin = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.co', secret: 'short' } });
    expect(badLogin.statusCode).toBe(422);
    expect(badLogin.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('duplicate registration is a CONFLICT, not a 500', async () => {
    await register('dup@test.dev', 'password-one');
    const second = await register('dup@test.dev', 'password-two');
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('CONFLICT');
  });

  it('refresh rotates the session: old token dies, new token works', async () => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
    const reg = await register('rot@test.dev', 'rotate-me-123');
    const accountId = reg.json().data.accountId as string;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,'member')`, [ws, accountId]);
    const token = (await login('rot@test.dev', 'rotate-me-123')).json().data.token as string;

    const refreshed = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(refreshed.statusCode).toBe(200);
    const newToken = refreshed.json().data.token as string;
    expect(newToken).not.toBe(token);

    // Old token is revoked.
    const oldUse = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws } });
    expect(oldUse.statusCode).toBe(401);
    // New token works.
    const newUse = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${newToken}`, 'x-workspace-id': ws } });
    expect(newUse.statusCode).toBe(200);
  });
});
