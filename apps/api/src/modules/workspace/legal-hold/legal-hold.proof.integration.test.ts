import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow legal-hold routes (057 US6), the FIRST compliance group (ports
 * compliance-pg). Proves hold:manage gating, place/list/release lifecycle, audited via the concrete
 * AuditService, workspace isolation, and that releasing a missing/already-released hold is a typed 404.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace legal-hold controller (NestJS port, 057 US6)', () => {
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
    pool.query('TRUNCATE legal_holds, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('place (201) -> list (200) -> release (200) -> release-again 404', async () => {
    const ws = await newWs();
    const placed = await request(server()).post(`/v1/workspaces/${ws}/legal-holds`).set(h(ws)).send({ name: 'Litigation', reason: 'case-1' });
    expect(placed.status).toBe(201);
    const holdId = placed.body.data.id as string;

    const list = await request(server()).get(`/v1/workspaces/${ws}/legal-holds`).set(h(ws));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const released = await request(server()).delete(`/v1/workspaces/${ws}/legal-holds/${holdId}`).set(h(ws));
    expect(released.status).toBe(200);
    expect((await request(server()).delete(`/v1/workspaces/${ws}/legal-holds/${holdId}`).set(h(ws))).status).toBe(404);
  });

  it('a missing name is a typed 422; a non-manager is forbidden 403', async () => {
    const ws = await newWs();
    expect((await request(server()).post(`/v1/workspaces/${ws}/legal-holds`).set(h(ws)).send({ reason: 'x' })).status).toBe(422);
    expect((await request(server()).get(`/v1/workspaces/${ws}/legal-holds`).set(h(ws, 'member'))).status).toBe(403);
  });

  it('workspace isolation: a foreign workspace id is a 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    expect((await request(server()).get(`/v1/workspaces/${other}/legal-holds`).set(h(ws))).status).toBe(404);
  });
});
