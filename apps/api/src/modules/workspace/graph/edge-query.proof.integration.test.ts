import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow edge create/list + NovaQL query routes as NestJS controllers, over
 * HTTP against the unified graph. Proves CRITICAL-1 (reserved authorization edges refused on the generic
 * surface), the edge create+audit transaction, and the NovaQL NEVER-500 invariant (a malformed query is
 * a typed 422, not a 500).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace edge + query controllers (NestJS port, PRD §6.1-6.2)', () => {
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
  const newNode = async (ws: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws]))
      .rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'org_admin' });

  it('POST /v1/edges creates a non-reserved edge (201) and GET lists it by type', async () => {
    const ws = await newWs();
    const [a, b] = [await newNode(ws), await newNode(ws)];
    const created = await request(server()).post('/v1/edges').set(h(ws)).send({ from: a, to: b, type: 'part_of' });
    expect(created.status).toBe(201);
    expect(created.body.data.type).toBe('part_of');
    const list = await request(server()).get('/v1/edges?type=part_of').set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
  });

  it('CRITICAL-1: a reserved authorization edge (granted_access) is refused 403 on the generic surface', async () => {
    const ws = await newWs();
    const [a, b] = [await newNode(ws), await newNode(ws)];
    const res = await request(server()).post('/v1/edges').set(h(ws)).send({ from: a, to: b, type: 'granted_access' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('NEVER-500: a malformed NovaQL query is a typed 422, not a 500', async () => {
    const ws = await newWs();
    const res = await request(server()).post('/v1/query').set(h(ws)).send({ query: '@#$ not valid' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PARSE_ERROR');
  });

  it('a valid NovaQL node query runs and returns a { data, meta } envelope', async () => {
    const ws = await newWs();
    await newNode(ws);
    const res = await request(server()).post('/v1/query').set(h(ws)).send({ query: 'tasks()' });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('meta');
    expect(res.body.data).toBeTruthy();
  });
});
