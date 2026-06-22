import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow API-key routes (US3). Proves member:manage gating, the plaintext-once
 * contract (digest/secret never listed), the no-escalation role cap, scope validation (422), revoke, and
 * workspace isolation.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace api-keys controller (NestJS port, US3)', () => {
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
    pool.query('TRUNCATE nodes, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('create returns the plaintext ONCE; list never exposes secret/digest', async () => {
    const ws = await newWs();
    const created = await request(server())
      .post(`/v1/workspaces/${ws}/api-keys`)
      .set(h(ws))
      .send({ name: 'CI', role: 'member', scopes: ['node:read'] });
    expect(created.status).toBe(201);
    expect(typeof created.body.data.secret).toBe('string');
    expect(created.body.data.digest).toBeUndefined();

    const list = await request(server()).get(`/v1/workspaces/${ws}/api-keys`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].secret).toBeUndefined();
    expect(list.body.data[0].digest).toBeUndefined();
    expect(list.body.data[0].prefix).toBeTruthy();
  });

  it('revoke (204) flips revoked=true in the listing', async () => {
    const ws = await newWs();
    const created = await request(server())
      .post(`/v1/workspaces/${ws}/api-keys`)
      .set(h(ws))
      .send({ name: 'CI', role: 'member', scopes: ['node:read'] });
    const keyId = created.body.data.id as string;
    expect((await request(server()).delete(`/v1/workspaces/${ws}/api-keys/${keyId}`).set(h(ws))).status).toBe(204);
    const list = await request(server()).get(`/v1/workspaces/${ws}/api-keys`).set(h(ws));
    expect(list.body.data[0].revoked).toBe(true);
  });

  it('no escalation: an org_admin cannot mint an org_owner key (403)', async () => {
    const ws = await newWs();
    const res = await request(server())
      .post(`/v1/workspaces/${ws}/api-keys`)
      .set(h(ws, 'org_admin'))
      .send({ name: 'K', role: 'org_owner', scopes: ['node:read'] });
    expect(res.status).toBe(403);
  });

  it('an unknown scope is a typed 422; a plain member is forbidden 403', async () => {
    const ws = await newWs();
    expect(
      (
        await request(server())
          .post(`/v1/workspaces/${ws}/api-keys`)
          .set(h(ws))
          .send({ name: 'K', role: 'member', scopes: ['not:a:real:scope'] })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(server())
          .post(`/v1/workspaces/${ws}/api-keys`)
          .set(h(ws, 'member'))
          .send({ name: 'K', role: 'member', scopes: ['node:read'] })
      ).status,
    ).toBe(403);
  });

  it('workspace isolation: a foreign workspace id is a 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    const res = await request(server()).get(`/v1/workspaces/${other}/api-keys`).set(h(ws));
    expect(res.status).toBe(404);
  });
});
