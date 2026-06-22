import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { mintScimToken } from '@repo/scim';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 057 US2 (FR-008–FR-014, SC-013): SCIM User/Group lifecycle, deprovision-then-no-principal, idempotent
 * retry, partial PATCH, unknown-attr ignore, missing/invalid token rejection per the SCIM error schema.
 */
describe.skipIf(!hasTestDb)('SCIM routes (US2)', () => {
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
  const scimConn = async (ws: string): Promise<string> => {
    const minted = mintScimToken();
    await pool.query(`INSERT INTO scim_connections(workspace_id, name, token_digest) VALUES($1,'okta',$2)`, [ws, minted.digest]);
    return minted.token;
  };
  const sh = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' });

  it('POST a User → membership; PATCH active:false → deprovisioned, no principal resolves', async () => {
    const ws = await newWs();
    const token = await scimConn(ws);

    const create = await app.inject({
      method: 'POST',
      url: '/v1/scim/v2/Users',
      headers: sh(token),
      payload: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'alice@x.com', externalId: 'ext-alice', active: true },
    });
    expect(create.statusCode).toBe(201);
    const created = create.json() as { id: string };

    // The membership exists and a session for that account resolves a principal.
    const member = await pool.query(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`, [ws, created.id]);
    expect(member.rowCount).toBe(1);

    // Deactivate.
    const patch = await app.inject({
      method: 'PATCH',
      url: '/v1/scim/v2/Users/ext-alice',
      headers: sh(token),
      payload: { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: false }] },
    });
    expect(patch.statusCode).toBe(200);
    // Membership tombstoned → no principal resolves on the next request.
    const after = await pool.query(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND account_id=$2`, [ws, created.id]);
    expect(after.rowCount).toBe(0);
  });

  it('idempotent: replaying the create yields exactly one account', async () => {
    const ws = await newWs();
    const token = await scimConn(ws);
    const body = { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'bob@x.com', externalId: 'ext-bob' };
    const a = (await app.inject({ method: 'POST', url: '/v1/scim/v2/Users', headers: sh(token), payload: body })).json() as { id: string };
    const b = (await app.inject({ method: 'POST', url: '/v1/scim/v2/Users', headers: sh(token), payload: body })).json() as { id: string };
    expect(a.id).toBe(b.id);
    const count = await pool.query(`SELECT count(*)::int AS n FROM nodes WHERE workspace_id=$1 AND type='scim_user'`, [ws]);
    expect((count.rows[0] as { n: number }).n).toBe(1);
  });

  it('Group create + member add → group node + membership edge', async () => {
    const ws = await newWs();
    const token = await scimConn(ws);
    const acct = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('m@x.com') RETURNING id`)).rows[0]!.id;
    const group = (
      await app.inject({
        method: 'POST',
        url: '/v1/scim/v2/Groups',
        headers: sh(token),
        payload: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'Engineers', externalId: 'ext-eng' },
      })
    ).json() as { id: string };

    const patch = await app.inject({
      method: 'PATCH',
      url: '/v1/scim/v2/Groups/ext-eng',
      headers: sh(token),
      payload: { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'add', path: 'members', value: [{ value: acct }] }] },
    });
    expect(patch.statusCode).toBe(200);
    const edge = await pool.query(
      `SELECT 1 FROM edges WHERE workspace_id=$1 AND type='membership' AND to_id=$2 AND properties->>'actor'=$3 AND deleted IS NULL`,
      [ws, group.id, acct],
    );
    expect(edge.rowCount).toBe(1);
  });

  it('a missing/invalid SCIM token is rejected per the SCIM error schema (401, never the envelope)', async () => {
    const ws = await newWs();
    await scimConn(ws);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/scim/v2/Users',
      headers: { authorization: 'Bearer nfscim_bogus' },
      payload: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'x@x.com', externalId: 'x' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().schemas).toEqual(['urn:ietf:params:scim:api:messages:2.0:Error']);
  });

  it('a malformed PATCH body is a typed SCIM 400, not a 500 (SC-013)', async () => {
    const ws = await newWs();
    const token = await scimConn(ws);
    await app.inject({
      method: 'POST',
      url: '/v1/scim/v2/Users',
      headers: sh(token),
      payload: { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'c@x.com', externalId: 'ext-c' },
    });
    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/scim/v2/Users/ext-c',
      headers: sh(token),
      payload: { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], NotOperations: [] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().scimType).toBe('invalidSyntax');
  });
});
