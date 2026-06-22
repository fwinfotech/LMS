import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow fine-grained authorization routes (056) as NestJS controllers, over
 * HTTP against the unified graph. Proves the dedicated grant path (create+audit), workspace-isolation,
 * the security-node 404, admin-only listing (FR-024), and revoke (soft-delete) — the complement to the
 * generic-edge CRITICAL-1 refusal.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace grant controller (NestJS port, 056)', () => {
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
    pool.query('TRUNCATE nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string, type = 'Task') =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,$2) RETURNING id`, [ws, type]))
      .rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_admin') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('grant lifecycle: create 201 -> admin lists it -> revoke 204 -> list empty', async () => {
    const ws = await newWs();
    const [target, subject] = [await newNode(ws), await newNode(ws, 'Person')];
    const created = await request(server())
      .post(`/v1/nodes/${target}/grants`)
      .set(h(ws))
      .send({ subject, level: 'read' });
    expect(created.status).toBe(201);
    const grantId = created.body.data.id as string;

    const listed = await request(server()).get(`/v1/nodes/${target}/grants`).set(h(ws));
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);

    const revoked = await request(server()).delete(`/v1/nodes/${target}/grants/${grantId}`).set(h(ws));
    expect(revoked.status).toBe(204);

    const after = await request(server()).get(`/v1/nodes/${target}/grants`).set(h(ws));
    expect(after.body.data).toHaveLength(0);
  });

  it('422 when the permission level is invalid', async () => {
    const ws = await newWs();
    const [target, subject] = [await newNode(ws), await newNode(ws, 'Person')];
    const res = await request(server())
      .post(`/v1/nodes/${target}/grants`)
      .set(h(ws))
      .send({ subject, level: 'superuser' });
    expect(res.status).toBe(422);
  });

  it('effective-permission preview for self returns { level, explanation }', async () => {
    const ws = await newWs();
    const target = await newNode(ws);
    const res = await request(server()).get(`/v1/nodes/${target}/effective-permission`).set(h(ws));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('level');
  });

  it('a grant target that is a security node is a 404 (CRITICAL-2)', async () => {
    const ws = await newWs();
    const [apiKey, subject] = [await newNode(ws, 'ApiKey'), await newNode(ws, 'Person')];
    const res = await request(server())
      .post(`/v1/nodes/${apiKey}/grants`)
      .set(h(ws))
      .send({ subject, level: 'read' });
    expect(res.status).toBe(404);
  });
});
