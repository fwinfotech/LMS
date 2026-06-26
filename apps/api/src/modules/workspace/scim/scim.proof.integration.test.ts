import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { mintScimToken } from '@repo/scim';
import { json } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow SCIM 2.0 routes (057 US2). Proves the SCIM-specific seams: token auth
 * (not a member session), the SCIM error schema (not the envelope), per-connection workspace scoping
 * (Art. II tenant isolation), and the User/Group provisioning lifecycle. No WorkspaceExceptionFilter here.
 */
const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace SCIM controller (NestJS port, 057 US2)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(json({ type: ['application/json', 'application/scim+json'] })); // mirror main.ts: parse the SCIM media type too (FR-043)
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool
      .query('TRUNCATE scim_connections, accounts, workspace_members, nodes, edges, sessions, audit_log, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  /** Seed a workspace + an enabled SCIM connection; return the workspace id + a valid bearer token. */
  const newConn = async (): Promise<{ ws: string; token: string }> => {
    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
    const minted = mintScimToken();
    await pool.query(
      `INSERT INTO scim_connections(workspace_id, name, token_digest, default_role, status) VALUES ($1,'idp',$2,'member','enabled')`,
      [ws, minted.digest],
    );
    return { ws, token: minted.token };
  };
  const server = () => app.getHttpServer();
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const user = (ext: string) => ({ schemas: [USER_SCHEMA], userName: `${ext}@x.test`, externalId: ext, active: true });

  it('a missing/invalid bearer token is a SCIM 401 (its own error schema, not the envelope)', async () => {
    const res = await request(server()).get('/v1/scim/v2/Users/anything');
    expect(res.status).toBe(401);
    expect(res.body.schemas).toContain('urn:ietf:params:scim:api:messages:2.0:Error');
    expect(res.body.error).toBeUndefined(); // NOT the workspace {error,meta} envelope
  });

  // The SCIM resource id in the path IS the externalId (the SP keys provisioning on the IdP's external id).
  it('User provisioning lifecycle: create 201 -> get 200 -> deprovision 204 (membership revoked, active:false)', async () => {
    const { ws, token } = await newConn();
    const created = await request(server()).post('/v1/scim/v2/Users').set(bearer(token)).send(user('ext-alice'));
    expect(created.status).toBe(201);
    expect(created.body.id).toBeTruthy();
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM workspace_members WHERE workspace_id=$1`, [ws])).rows[0]!.n).toBe('1');

    expect((await request(server()).get('/v1/scim/v2/Users/ext-alice').set(bearer(token))).status).toBe(200);
    expect((await request(server()).delete('/v1/scim/v2/Users/ext-alice').set(bearer(token))).status).toBe(204);
    // SCIM deprovision is a deactivation: membership is revoked, the link is kept active:false (re-provision idempotency).
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM workspace_members WHERE workspace_id=$1`, [ws])).rows[0]!.n).toBe('0');
    const after = await request(server()).get('/v1/scim/v2/Users/ext-alice').set(bearer(token));
    expect(after.status).toBe(200);
    expect(after.body.active).toBe(false);
  });

  // FR-043: a real IdP sends the SCIM media type, not application/json. The bootstrap registers a parser
  // for it; without that the body arrives unparsed and the create fails missing userName.
  it('accepts the application/scim+json media type: create User over scim+json is parsed -> 201', async () => {
    const { token } = await newConn();
    const created = await request(server())
      .post('/v1/scim/v2/Users')
      .set(bearer(token))
      .set('Content-Type', 'application/scim+json')
      .send(JSON.stringify(user('ext-ct')));
    expect(created.status).toBe(201);
    expect(created.body.userName).toBe('ext-ct@x.test');
  });

  it('Group provisioning: create 201 -> get 200 -> delete 204', async () => {
    const { token } = await newConn();
    const created = await request(server())
      .post('/v1/scim/v2/Groups')
      .set(bearer(token))
      .send({ schemas: [GROUP_SCHEMA], displayName: 'Engineers', externalId: 'ext-eng' });
    expect(created.status).toBe(201);
    expect((await request(server()).get('/v1/scim/v2/Groups/ext-eng').set(bearer(token))).status).toBe(200);
    expect((await request(server()).delete('/v1/scim/v2/Groups/ext-eng').set(bearer(token))).status).toBe(204);
  });

  it('tenant isolation: a token for workspace B cannot read a user provisioned in workspace A (404)', async () => {
    const a = await newConn();
    const b = await newConn();
    await request(server()).post('/v1/scim/v2/Users').set(bearer(a.token)).send(user('ext-iso'));
    const cross = await request(server()).get('/v1/scim/v2/Users/ext-iso').set(bearer(b.token));
    expect(cross.status).toBe(404); // never reachable across workspaces (Art. II)
  });
});
