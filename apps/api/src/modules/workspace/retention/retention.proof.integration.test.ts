import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 — the ported NovaFlow retention routes (057 US5), closing the compliance suite. Proves
 * retention:manage gating, scope validation at definition time (typed 422), the manual sweep (tombstones
 * in-scope/over-threshold data), the legal-hold SKIP (held data is never swept, FR-024), and isolation.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace retention controller (NestJS port, 057 US5)', () => {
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
    pool.query('TRUNCATE retention_rules, legal_holds, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  // Seeded a day in the past so it is over the (1s) retention age threshold.
  const newTask = async (ws: string, owner?: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, created_by, created) VALUES ($1,'Task',$2, now() - interval '1 day') RETURNING id`,
        [ws, owner ?? null],
      )
    ).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });
  const rule = (ws: string) => request(server()).post(`/v1/workspaces/${ws}/retention-rules`).set(h(ws)).send({ name: 'old tasks', scopeQuery: 'tasks()', ageSeconds: 1 });

  it('create rule (201) -> list (200) -> sweep tombstones in-scope data (200) -> disable (200)', async () => {
    const ws = await newWs();
    await newTask(ws);
    const created = await rule(ws);
    expect(created.status).toBe(201);
    const ruleId = created.body.data.id as string;

    expect((await request(server()).get(`/v1/workspaces/${ws}/retention-rules`).set(h(ws))).body.data).toHaveLength(1);

    const swept = await request(server()).post(`/v1/workspaces/${ws}/retention-rules/${ruleId}/sweep`).set(h(ws));
    expect(swept.status).toBe(200);
    expect(swept.body.data.swept).toBe(1);

    const disabled = await request(server()).delete(`/v1/workspaces/${ws}/retention-rules/${ruleId}`).set(h(ws));
    expect(disabled.status).toBe(200);
    expect(disabled.body.data.status).toBe('disabled');
  });

  it('a bad NovaQL scope query is a typed 422; sweeping a missing rule is 404', async () => {
    const ws = await newWs();
    const bad = await request(server()).post(`/v1/workspaces/${ws}/retention-rules`).set(h(ws)).send({ name: 'x', scopeQuery: '@@@ not valid', ageSeconds: 0 });
    expect(bad.status).toBe(422);
    expect((await request(server()).post(`/v1/workspaces/${ws}/retention-rules/${uuidv7()}/sweep`).set(h(ws))).status).toBe(404);
  });

  it('SKIP: data under a legal hold is never swept (FR-024)', async () => {
    const ws = await newWs();
    await newTask(ws);
    // A scope-query hold covers the Task; the per-node hold check then vetoes the sweep.
    await request(server()).post(`/v1/workspaces/${ws}/legal-holds`).set(h(ws)).send({ name: 'Case', scopeQuery: 'tasks()' });
    const created = await rule(ws);
    const swept = await request(server()).post(`/v1/workspaces/${ws}/retention-rules/${created.body.data.id}/sweep`).set(h(ws));
    expect(swept.status).toBe(200);
    expect(swept.body.data.swept).toBe(0);
    expect(swept.body.data.skippedHeld).toBeGreaterThanOrEqual(1);
  });

  it('non-manager 403; cross-workspace 404', async () => {
    const ws = await newWs();
    const other = await newWs();
    expect((await request(server()).get(`/v1/workspaces/${ws}/retention-rules`).set(h(ws, 'member'))).status).toBe(403);
    expect((await request(server()).get(`/v1/workspaces/${other}/retention-rules`).set(h(ws))).status).toBe(404);
  });
});
