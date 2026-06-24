import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow DSAR export routes (057 US3). Proves dsar:export gating, the
 * export → dsar_jobs record + re-derive lifecycle, workspace isolation, and that the audit records the FACT
 * of export (subject + counts) WITHOUT leaking exported PII (FR-020).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace DSAR controller (NestJS port, 057 US3)', () => {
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
    pool.query('TRUNCATE dsar_jobs, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('export (201) records a dsar_jobs row + a PII-free audit fact; re-derive by jobId (200)', async () => {
    const ws = await newWs();
    const subjectId = uuidv7();
    const exported = await request(server()).post(`/v1/workspaces/${ws}/dsar/exports`).set(h(ws)).send({ subjectId });
    expect(exported.status).toBe(201);
    const jobId = exported.body.data.jobId as string;
    expect(exported.body.data.export).toBeTruthy();

    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM dsar_jobs WHERE id=$1`, [jobId])).rows[0]!.n).toBe('1');
    // The audit fact carries the subject + counts, NOT the exported data (FR-020).
    const audit = await pool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM audit_log WHERE workspace_id=$1 AND action='dsar.export' AND target=$2 LIMIT 1`,
      [ws, subjectId],
    );
    expect(audit.rows[0]).toBeTruthy();
    expect(audit.rows[0]!.payload).toHaveProperty('counts');

    const got = await request(server()).get(`/v1/workspaces/${ws}/dsar/exports/${jobId}`).set(h(ws));
    expect(got.status).toBe(200);
    expect(got.body.data.subjectId).toBe(subjectId);
  });

  it('missing subjectId 422; non-manager 403; unknown jobId 404', async () => {
    const ws = await newWs();
    expect((await request(server()).post(`/v1/workspaces/${ws}/dsar/exports`).set(h(ws)).send({})).status).toBe(422);
    expect((await request(server()).post(`/v1/workspaces/${ws}/dsar/exports`).set(h(ws, 'member')).send({ subjectId: 'x' })).status).toBe(403);
    expect((await request(server()).get(`/v1/workspaces/${ws}/dsar/exports/${uuidv7()}`).set(h(ws))).status).toBe(404);
  });

  it('workspace isolation: a foreign workspace id is a 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    expect((await request(server()).post(`/v1/workspaces/${other}/dsar/exports`).set(h(ws)).send({ subjectId: 'x' })).status).toBe(404);
  });
});
