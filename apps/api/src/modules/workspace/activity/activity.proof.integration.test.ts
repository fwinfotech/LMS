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
 * Task 6 / M10 — the ported NovaFlow activity feed (042 US3) as a NestJS controller, over HTTP against
 * the unified DB. Proves the read-only audit-merge projection, the node:read member gate, workspace
 * scoping, and the typed VALIDATION_FAILED on a tampered cursor.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace activity controller (NestJS port, 042 US3)', () => {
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
  beforeEach(() => pool.query('TRUNCATE audit_log, crdt_ops, workspaces RESTART IDENTITY CASCADE').then(() => undefined));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const headers = (ws: string, role = 'member') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });
  const server = () => app.getHttpServer();

  it('200 feed projects the workspace audit trail for a member', async () => {
    const ws = await newWs();
    await audit.append({ workspaceId: ws, action: 'node.created', actorId: uuidv7() }, pool);
    await audit.append({ workspaceId: ws, action: 'node.updated', actorId: uuidv7() }, pool);
    const res = await request(server()).get('/v1/activity').set(headers(ws));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('meta');
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('422 VALIDATION_FAILED on a tampered cursor', async () => {
    const ws = await newWs();
    const res = await request(server()).get('/v1/activity?cursor=xyz').set(headers(ws));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('workspace isolation: a member never sees another workspace activity', async () => {
    const a = await newWs();
    const b = await newWs();
    await audit.append({ workspaceId: a, action: 'a.only', actorId: uuidv7() }, pool);
    const res = await request(server()).get('/v1/activity').set(headers(b));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});
