import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow right-to-erasure routes (057 US4). Proves data:erase gating, the
 * explicit-confirm requirement (FR-026), crypto-shred + idempotency (dynamic 201 erased / 200 noop), the
 * legal-hold VETO (409, FR-024 — the adversarial-critical irreversibility guard), and workspace isolation.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace erasure controller (NestJS port, 057 US4)', () => {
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
    pool
      .query('TRUNCATE erasure_jobs, legal_holds, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  it('confirm required (422); first erase 201; idempotent re-erase 200 (noop); status reads back', async () => {
    const ws = await newWs();
    const subjectId = uuidv7();
    expect((await request(server()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws)).send({ subjectId })).status).toBe(422); // no confirm

    const first = await request(server()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws)).send({ subjectId, confirm: true });
    expect(first.status).toBe(201);
    expect(first.body.data.status).toBe('erased');
    expect(first.body.data.pseudonym).toBeTruthy();

    const second = await request(server()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws)).send({ subjectId, confirm: true });
    expect(second.status).toBe(200);
    expect(second.body.data.status).toBe('noop');

    const status = await request(server()).get(`/v1/workspaces/${ws}/erasures/${subjectId}`).set(h(ws));
    expect(status.status).toBe(200);
    expect(status.body.data.status).toBe('completed');
  });

  it('VETO: erasing a subject under a legal hold is refused 409, never destructive (FR-024)', async () => {
    const ws = await newWs();
    const subjectId = uuidv7();
    // The subject owns a node; a legal hold over the subject covers it.
    await pool.query(`INSERT INTO nodes(workspace_id, type, created_by) VALUES ($1,'Task',$2)`, [ws, subjectId]);
    const held = await request(server()).post(`/v1/workspaces/${ws}/legal-holds`).set(h(ws)).send({ name: 'Case', subjectId });
    expect(held.status).toBe(201);

    const blocked = await request(server()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws)).send({ subjectId, confirm: true });
    expect(blocked.status).toBe(409);
    // The subject was NOT erased while held.
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM erasure_jobs WHERE workspace_id=$1 AND subject_id=$2`, [ws, subjectId])).rows[0]!.n).toBe('0');
  });

  it('non-manager 403; unknown subject status is "none"; cross-workspace 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    expect((await request(server()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws, 'member')).send({ subjectId: 'x', confirm: true })).status).toBe(403);
    expect((await request(server()).get(`/v1/workspaces/${ws}/erasures/${uuidv7()}`).set(h(ws))).body.data.status).toBe('none');
    expect((await request(server()).get(`/v1/workspaces/${other}/erasures/x`).set(h(ws))).status).toBe(404);
  });
});
