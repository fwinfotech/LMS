import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-SECURITY-NODES-SEALED (CRITICAL-2): ApiKey/Invitation nodes carry credential-equivalent state
 * (digest, role, scopes, revoked, invite status/role). They are graph nodes (Art. I) but must NOT be
 * reachable through the generic node/query routes, which are gated only on `node:*` (min role member)
 * with no type guard. Without the seal a plain member could:
 *   - PATCH a revoked ApiKey back to `revoked:false` (revocation bypass, FR-018/SC-004)
 *   - PATCH an ApiKey's role/scopes up to super_admin (escalation)
 *   - PATCH an Invitation's role up / status back to `pending` (escalation / un-consume, FR-023/FR-025)
 *   - enumerate these nodes (ids, role, scopes) via GET /v1/nodes/:id or POST /v1/query
 * Every such generic-surface touch must be a plain 404 — the nodes are managed only via their
 * dedicated, role-capped routes.
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-SECURITY-NODES-SEALED: generic node routes refuse ApiKey/Invitation', () => {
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

  const sessionFor = async (role: string, email: string) => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('A') RETURNING id`)).rows[0]!.id;
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [ws, acct, role]);
    const { PgSessionStore } = await import('@repo/auth');
    const token = (await new PgSessionStore(pool).issue(acct, 60_000)).token;
    return { ws, acct, headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws } };
  };

  it('a member cannot un-revoke / escalate an ApiKey via PATCH /v1/nodes/:id (404, untouched)', async () => {
    // An admin mints + revokes a member-scoped key. Its node id is the target.
    const admin = await sessionFor('org_admin', 'admin1@test.dev');
    const create = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${admin.ws}/api-keys`,
      headers: admin.headers,
      payload: { name: 'k', role: 'member', scopes: ['node:read'] },
    });
    const keyId = create.json().data.id as string;
    const keySecret = create.json().data.secret as string;
    await app.inject({ method: 'DELETE', url: `/v1/workspaces/${admin.ws}/api-keys/${keyId}`, headers: admin.headers });

    // A plain member in the same workspace tries the generic-node tamper paths.
    const member = await sessionAddedTo(admin.ws, 'member', 'mem1@test.dev');

    const unrevoke = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${keyId}`,
      headers: member.headers,
      payload: { properties: { name: 'k', revoked: false } },
    });
    expect(unrevoke.statusCode).toBe(404);

    const escalate = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${keyId}`,
      headers: member.headers,
      payload: {
        properties: {
          name: 'k',
          role: 'super_admin',
          scopes: ['workspace:manage', 'role:manage', 'member:manage', 'node:read', 'node:create'],
        },
      },
    });
    expect(escalate.statusCode).toBe(404);

    // Proof the node was untouched: the revoked key is still 401 on use (no reactivation, no escalation).
    const seed = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [admin.ws])).rows[0]!.id;
    const use = await app.inject({ method: 'GET', url: `/v1/nodes/${seed}`, headers: { authorization: `Bearer ${keySecret}` } });
    expect(use.statusCode).toBe(401);

    // And the stored row still says revoked:true, member role.
    const row = (await pool.query<{ properties: { revoked: boolean; role: string } }>(`SELECT properties FROM nodes WHERE id=$1`, [keyId])).rows[0]!;
    expect(row.properties.revoked).toBe(true);
    expect(row.properties.role).toBe('member');
  });

  it('a member cannot escalate / un-consume an Invitation via PATCH /v1/nodes/:id (404, untouched)', async () => {
    const admin = await sessionFor('org_admin', 'admin2@test.dev');
    const invite = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${admin.ws}/invites`,
      headers: admin.headers,
      payload: { email: 'invitee@test.dev', role: 'member' },
    });
    const inviteId = invite.json().data.inviteId as string;

    const member = await sessionAddedTo(admin.ws, 'member', 'mem2@test.dev');
    const tamper = await app.inject({
      method: 'PATCH',
      url: `/v1/nodes/${inviteId}`,
      headers: member.headers,
      payload: { properties: { email: 'invitee@test.dev', role: 'org_owner', status: 'pending' } },
    });
    expect(tamper.statusCode).toBe(404);

    const row = (await pool.query<{ properties: { role: string; status: string } }>(`SELECT properties FROM nodes WHERE id=$1`, [inviteId])).rows[0]!;
    expect(row.properties.role).toBe('member');
    expect(row.properties.status).toBe('pending'); // unchanged from its original pending, role NOT raised
  });

  it('a member cannot read security nodes via GET /v1/nodes/:id or enumerate them via POST /v1/query (404)', async () => {
    const admin = await sessionFor('org_admin', 'admin3@test.dev');
    const create = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${admin.ws}/api-keys`,
      headers: admin.headers,
      payload: { name: 'k', role: 'member', scopes: ['node:read'] },
    });
    const keyId = create.json().data.id as string;

    const member = await sessionAddedTo(admin.ws, 'member', 'mem3@test.dev');

    const get = await app.inject({ method: 'GET', url: `/v1/nodes/${keyId}`, headers: member.headers });
    expect(get.statusCode).toBe(404);

    const query = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: member.headers,
      payload: { query: 'ApiKey' },
    });
    expect(query.statusCode).toBe(404);

    const inviteQuery = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: member.headers,
      payload: { query: 'Invitation' },
    });
    expect(inviteQuery.statusCode).toBe(404);
  });

  // Add a member to an EXISTING workspace (so admin + member share the same ws).
  async function sessionAddedTo(ws: string, role: string, email: string) {
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`, [ws, acct, role]);
    const { PgSessionStore } = await import('@repo/auth');
    const token = (await new PgSessionStore(pool).issue(acct, 60_000)).token;
    return { acct, headers: { authorization: `Bearer ${token}`, 'x-workspace-id': ws } };
  }
});
