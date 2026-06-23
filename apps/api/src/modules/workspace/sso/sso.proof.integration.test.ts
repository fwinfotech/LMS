import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow SSO routes (057 US1), a PUBLIC (guard-less) controller. Proves the
 * security-critical contract: SP metadata exposes no secrets, a missing/bogus assertion is a typed
 * 422/401 with NO session minted (never a 500), and a missing connection is 404. (The full valid-assertion
 * → session resolution is covered by @repo/sso's unit tests + the still-green Fastify integration tests.)
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace SSO controller (NestJS port, 057 US1)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool.query('TRUNCATE sso_connections, sessions, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const seedConn = async (ws: string, slug: string) =>
    pool.query(
      `INSERT INTO sso_connections(workspace_id, slug, kind, config, enforced, status)
       VALUES ($1,$2,'oidc',$3::jsonb, true, 'enabled')`,
      [ws, slug, JSON.stringify({ issuer: 'https://idp.test', audience: 'novaflow', jwks: [] })],
    );
  const server = () => app.getHttpServer();

  it('GET metadata returns public config only (no secrets); missing connection 404', async () => {
    const ws = await newWs();
    await seedConn(ws, 'okta');
    const res = await request(server()).get(`/v1/auth/sso/${ws}/okta/metadata`);
    expect(res.status).toBe(200);
    expect(res.body.data.issuer).toBe('https://idp.test');
    expect(res.body.data.kind).toBe('oidc');
    expect(res.body.data.secret_enc).toBeUndefined();
    expect(res.body.data.config).toBeUndefined(); // the full config (jwks/secrets) is never returned

    expect((await request(server()).get(`/v1/auth/sso/${ws}/nope/metadata`)).status).toBe(404);
  });

  it('callback with a missing assertion is a typed 422 (no session minted)', async () => {
    const ws = await newWs();
    await seedConn(ws, 'okta');
    const res = await request(server()).post(`/v1/auth/sso/${ws}/okta/callback`).send({});
    expect(res.status).toBe(422);
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM sessions`)).rows[0]!.n).toBe('0');
  });

  it('callback with a bogus id_token is a typed 401, never a 500, and mints no session', async () => {
    const ws = await newWs();
    await seedConn(ws, 'okta');
    const res = await request(server()).post(`/v1/auth/sso/${ws}/okta/callback`).send({ id_token: 'not.a.jwt' });
    expect(res.status).toBe(401);
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM sessions`)).rows[0]!.n).toBe('0');
  });

  it('callback on a missing connection is a 404 (no leak)', async () => {
    const ws = await newWs();
    expect((await request(server()).post(`/v1/auth/sso/${ws}/ghost/callback`).send({ id_token: 'x' })).status).toBe(404);
  });

  it('GET callback stub confirms the endpoint (200) without a principal', async () => {
    const ws = await newWs();
    await seedConn(ws, 'okta');
    const res = await request(server()).get(`/v1/auth/sso/${ws}/okta/callback`);
    expect(res.status).toBe(200);
    expect(res.body.data.connection).toBe('okta');
  });
});
