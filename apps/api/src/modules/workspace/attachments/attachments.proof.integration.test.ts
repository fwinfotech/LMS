import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow attachment routes (058). Proves the metadata-only presign (bytes never
 * traverse the API, INV-BYTES-NOT-IN-API), validation as typed 422, workspace-scoped target resolution, the
 * ready-only listing, and 404s for unknown attachments. NODE_ENV=test uses the in-memory storage adapter.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace attachments controller (NestJS port, 058)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    process.env.NODE_ENV = 'test';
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
  const newTask = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])).rows[0]!.id;
  const server = () => app.getHttpServer();
  // org_admin so assertCanModifyTarget passes on a workspace-seeded (unowned) target node.
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'org_admin' });

  it('presign (201) returns an upload URL + metadata, never bytes', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    const res = await request(server())
      .post('/v1/attachments')
      .set(h(ws))
      .send({ targetId: target, filename: 'report.pdf', contentType: 'application/pdf', declaredSize: 1024 });
    expect(res.status).toBe(201);
    expect(typeof res.body.data.uploadUrl).toBe('string');
    expect(typeof res.body.data.attachmentId).toBe('string');
    expect(res.body.data.filename).toBe('report.pdf');
  });

  it('validation: missing fields and a non-positive declaredSize are typed 422s', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    expect((await request(server()).post('/v1/attachments').set(h(ws)).send({ targetId: target, contentType: 'x', declaredSize: 1 })).status).toBe(422);
    expect((await request(server()).post('/v1/attachments').set(h(ws)).send({ targetId: target, filename: 'f', contentType: 'x', declaredSize: 0 })).status).toBe(422);
  });

  it('GET /v1/nodes/:id/attachments lists ready attachments (empty before any finalize)', async () => {
    const ws = await newWs();
    const target = await newTask(ws);
    await request(server()).post('/v1/attachments').set(h(ws)).send({ targetId: target, filename: 'f.png', contentType: 'image/png', declaredSize: 10 });
    const list = await request(server()).get(`/v1/nodes/${target}/attachments`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([]); // a pending (un-finalized) attachment is not listed
  });

  it('finalize / download-url / remove of an unknown attachment are 404', async () => {
    const ws = await newWs();
    const missing = uuidv7();
    expect((await request(server()).post(`/v1/attachments/${missing}/finalize`).set(h(ws))).status).toBe(404);
    expect((await request(server()).post(`/v1/attachments/${missing}/download-url`).set(h(ws))).status).toBe(404);
    expect((await request(server()).delete(`/v1/attachments/${missing}`).set(h(ws))).status).toBe(404);
  });

  it('an unauthenticated request is rejected 401', async () => {
    const res = await request(server()).get(`/v1/nodes/${uuidv7()}/attachments`);
    expect(res.status).toBe(401);
  });
});
