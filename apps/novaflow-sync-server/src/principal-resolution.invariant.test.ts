import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-HEADER-NO-PRINCIPAL (SC-001) + INV-NO-ESCALATION (SC-002) at the resolution seam. With the
 * dev-header path OFF (production config), legacy `x-*` headers alone resolve NO principal and a
 * protected route answers 401. No header/body/query value can raise the resolved role above the
 * stored membership. Includes adversarial red-team cases (T049): header-bypass, role-claim forgery,
 * replayed-revoked credential, and cross-workspace selection.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-HEADER-NO-PRINCIPAL / INV-NO-ESCALATION', () => {
  let pool: Pool;
  let prod: FastifyInstance; // dev headers OFF

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    prod = buildApp({ pool, devHeaders: false });
    await prod.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await prod.close();
    await pool.end();
  });

  const seed = async (role: string) => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('a@test.dev') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [ws, acct, role]);
    return { ws, acct };
  };
  const sessionToken = async (accountId: string): Promise<string> => {
    const { PgSessionStore } = await import('@repo/auth');
    const store = new PgSessionStore(pool);
    return (await store.issue(accountId, 60_000)).token;
  };

  it('dev headers alone resolve NO principal → protected route is 401 (INV-HEADER-NO-PRINCIPAL)', async () => {
    const { ws } = await seed('member');
    const res = await prod.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { 'x-account-id': 'anything', 'x-workspace-id': ws, 'x-role': 'org_owner' },
      payload: { type: 'Task', properties: { title: 'x' } },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('a forged x-role header cannot elevate a real session (INV-NO-ESCALATION)', async () => {
    const { ws, acct } = await seed('member'); // stored role is member
    const token = await sessionToken(acct);
    // Try to claim org_owner via the header; a member-only action (member:manage) must still be 403.
    const me = await prod.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws, 'x-role': 'org_owner' },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.role).toBe('member'); // header ignored; membership wins

    const forbidden = await prod.inject({
      method: 'GET',
      url: `/v1/workspaces/${ws}/members`,
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws, 'x-role': 'org_owner' },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('a session for a workspace with no membership resolves no principal (401)', async () => {
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('m@test.dev') RETURNING id`)).rows[0]!.id;
    const otherWs = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('Other') RETURNING id`)).rows[0]!.id;
    const token = await sessionToken(acct); // account exists but is NOT a member of otherWs
    const res = await prod.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': otherWs },
    });
    expect(res.statusCode).toBe(401);
  });

  it('red-team: a replayed REVOKED session token resolves no principal (401)', async () => {
    const { ws, acct } = await seed('member');
    const { PgSessionStore } = await import('@repo/auth');
    const store = new PgSessionStore(pool);
    const { token } = await store.issue(acct, 60_000);
    await store.revoke(token);
    const res = await prod.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws },
    });
    expect(res.statusCode).toBe(401);
  });

  it('red-team: a garbage/forged bearer token resolves no principal (401)', async () => {
    const { ws } = await seed('member');
    const res = await prod.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: 'Bearer totally-made-up-token', 'x-workspace-id': ws },
    });
    expect(res.statusCode).toBe(401);
  });

  it('dev-header path (when enabled) still works for the transition (backward compat)', async () => {
    const dev = buildApp({ pool, devHeaders: true });
    await dev.ready();
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('Dev') RETURNING id`)).rows[0]!.id;
    const res = await dev.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: { 'x-account-id': 'devuser', 'x-workspace-id': ws, 'x-role': 'member' },
      payload: { type: 'Task', properties: { title: 'x' } },
    });
    expect(res.statusCode).toBe(201);
    await dev.close();
  });
});
