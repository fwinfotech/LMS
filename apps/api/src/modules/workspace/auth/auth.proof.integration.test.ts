import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow auth routes (US1) as NestJS controllers. Proves the register→login→
 * refresh→logout lifecycle, the UNIFORM login failure (unknown email == wrong secret, FR-003), the durable
 * rate limit (FR-008), the soft-guard anonymous vs authed split, and validation as a typed 422.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace auth controller (NestJS port, US1)', () => {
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
    pool.query('TRUNCATE accounts, sessions, auth_attempts, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const server = () => app.getHttpServer();
  const email = () => `u-${uuidv7()}@x.test`;

  it('register (201) -> login (200, token) -> refresh rotates -> logout', async () => {
    const e = email();
    const reg = await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    expect(reg.status).toBe(201);
    const accountId = reg.body.data.accountId as string;

    const login = await request(server()).post('/v1/auth/login').send({ email: e, secret: 'supersecret1' });
    expect(login.status).toBe(200);
    expect(login.body.data.accountId).toBe(accountId);
    const token = login.body.data.token as string;

    const refresh = await request(server()).post('/v1/auth/refresh').send({ token });
    expect(refresh.status).toBe(200);
    expect(refresh.body.data.token).not.toBe(token); // rotation: a fresh token

    // logout needs a principal — supplied via dev headers (the app's auth seam).
    const logout = await request(server())
      .post('/v1/auth/logout')
      .set({ 'x-account-id': accountId, 'x-workspace-id': uuidv7(), 'x-role': 'member' })
      .send({});
    expect(logout.status).toBe(200);
  });

  it('duplicate registration is a 409 CONFLICT', async () => {
    const e = email();
    await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    const dup = await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    expect(dup.status).toBe(409);
  });

  it('UNIFORM login failure: unknown email and wrong secret return the SAME 401 (FR-003)', async () => {
    const e = email();
    await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    const wrongSecret = await request(server()).post('/v1/auth/login').send({ email: e, secret: 'wrongwrong1' });
    const unknownEmail = await request(server()).post('/v1/auth/login').send({ email: email(), secret: 'supersecret1' });
    expect(wrongSecret.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongSecret.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it('repeated failures trip a durable rate limit (429, FR-008)', async () => {
    const e = email();
    await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await request(server()).post('/v1/auth/login').send({ email: e, secret: 'wrongwrong1' })).status);
    }
    expect(statuses).toContain(429);
  });

  it('validation: a short secret is a typed 422; me/logout without a principal are 401', async () => {
    expect((await request(server()).post('/v1/auth/register').send({ email: email(), secret: 'x' })).status).toBe(422);
    expect((await request(server()).get('/v1/auth/me')).status).toBe(401);
    expect((await request(server()).post('/v1/auth/logout').send({})).status).toBe(401);
  });

  it('GET /v1/auth/me returns the active principal identity', async () => {
    const e = email();
    const reg = await request(server()).post('/v1/auth/register').send({ email: e, secret: 'supersecret1' });
    const accountId = reg.body.data.accountId as string;
    const me = await request(server())
      .get('/v1/auth/me')
      .set({ 'x-account-id': accountId, 'x-workspace-id': uuidv7(), 'x-role': 'member' });
    expect(me.status).toBe(200);
    expect(me.body.data.accountId).toBe(accountId);
    expect(me.body.data.email).toBe(e);
  });
});
