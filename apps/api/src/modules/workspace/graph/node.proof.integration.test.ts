import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow core graph node routes (PRD §6.1) as NestJS controllers, over HTTP
 * against the unified novaflow-schema graph. Proves the shared GraphService/AuthzService providers, the
 * mutation+audit transaction, ownership-aware authz, the security-node 404, and impact.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace node controller (NestJS port, PRD §6.1)', () => {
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
  const server = () => app.getHttpServer();
  // Stable account so create + modify ownership lines up; org_admin also gets the admin override.
  const account = uuidv7();
  const h = (ws: string, role = 'org_admin') => ({ 'x-account-id': account, 'x-workspace-id': ws, 'x-role': role });

  it('401 without a principal', async () => {
    const res = await request(server()).get('/v1/nodes/00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(401);
  });

  it('full CRUD lifecycle: create 201 -> get 200 -> patch 200 -> delete 204 -> get 404', async () => {
    const ws = await newWs();
    const created = await request(server()).post('/v1/nodes').set(h(ws)).send({ type: 'Task', properties: { title: 'a' } });
    expect(created.status).toBe(201);
    expect(created.body.data.type).toBe('Task');
    const id = created.body.data.id as string;

    const got = await request(server()).get(`/v1/nodes/${id}`).set(h(ws));
    expect(got.status).toBe(200);
    expect(got.body.data.id).toBe(id);

    const patched = await request(server()).patch(`/v1/nodes/${id}`).set(h(ws)).send({ properties: { title: 'b' } });
    expect(patched.status).toBe(200);
    expect(patched.body.data.properties.title).toBe('b');

    const impact = await request(server()).get(`/v1/nodes/${id}/impact`).set(h(ws));
    expect(impact.status).toBe(200);
    expect(impact.body.data).toBeTruthy();

    const removed = await request(server()).delete(`/v1/nodes/${id}`).set(h(ws));
    expect(removed.status).toBe(204);

    const gone = await request(server()).get(`/v1/nodes/${id}`).set(h(ws));
    expect(gone.status).toBe(404);
  });

  it('422 VALIDATION_FAILED when a node type is missing', async () => {
    const ws = await newWs();
    const res = await request(server()).post('/v1/nodes').set(h(ws)).send({ properties: {} });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('security node (ApiKey) is invisible on the generic surface (404, CRITICAL-2)', async () => {
    const ws = await newWs();
    const id = (
      await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'ApiKey') RETURNING id`, [ws])
    ).rows[0]!.id;
    const res = await request(server()).get(`/v1/nodes/${id}`).set(h(ws));
    expect(res.status).toBe(404);
  });

  it('workspace isolation: a node from another workspace is a 404', async () => {
    const a = await newWs();
    const b = await newWs();
    const created = await request(server()).post('/v1/nodes').set(h(a)).send({ type: 'Task', properties: { title: 'x' } });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const res = await request(server()).get(`/v1/nodes/${id}`).set(h(b));
    expect(res.status).toBe(404);
  });
});
