import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuditService } from '@repo/audit';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow audit-ledger routes (042) running as NestJS controllers, exercised
 * over HTTP against the unified novaflow-schema hash-chained audit_log. Proves the role gate
 * (audit:read = org_admin+), workspace scoping, the seq-cursor list, head + verify, and the typed
 * VALIDATION_FAILED on a tampered cursor — all on the real @repo/audit AuditService.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace audit controller (NestJS port, 042)', () => {
  let app: INestApplication;
  let pool: Pool;
  let audit: AuditService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
    audit = new AuditService(pool);
  });
  beforeEach(() => pool.query('TRUNCATE audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const headers = (ws: string, role: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });
  const server = () => app.getHttpServer();
  const seed = (ws: string, action: string) => audit.append({ workspaceId: ws, action, actorId: uuidv7() }, pool);

  it('403 FORBIDDEN for a non-admin member (audit:read = org_admin+)', async () => {
    const ws = await newWs();
    const res = await request(server()).get('/v1/audit').set(headers(ws, 'member'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('200 list + head reflect the workspace chain for an org_admin', async () => {
    const ws = await newWs();
    await seed(ws, 'node.created');
    await seed(ws, 'node.updated');
    const list = await request(server()).get('/v1/audit').set(headers(ws, 'org_admin'));
    expect(list.status).toBe(200);
    expect(list.body).toHaveProperty('meta');
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.map((e: { action: string }) => e.action)).toEqual(['node.created', 'node.updated']);

    const head = await request(server()).get('/v1/audit/head').set(headers(ws, 'org_admin'));
    expect(head.status).toBe(200);
    expect(head.body.data).toBeTruthy();
  });

  it('200 verify confirms the untampered chain', async () => {
    const ws = await newWs();
    await seed(ws, 'node.created');
    const res = await request(server()).get('/v1/audit/verify').set(headers(ws, 'org_admin'));
    expect(res.status).toBe(200);
    expect(res.body.data).toBeTruthy();
  });

  it('422 VALIDATION_FAILED on a tampered seq cursor (never a 500)', async () => {
    const ws = await newWs();
    const res = await request(server()).get('/v1/audit?cursor=not-a-number').set(headers(ws, 'org_admin'));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('workspace isolation: an org_admin never sees another workspace chain', async () => {
    const a = await newWs();
    const b = await newWs();
    await seed(a, 'a.only');
    const res = await request(server()).get('/v1/audit').set(headers(b, 'org_admin'));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});
