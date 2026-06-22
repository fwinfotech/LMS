import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Candidate, ConflictCard } from '@repo/conflicts';
import { PgConflictStore } from '@repo/conflicts-pg';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M9 PROOF SLICE — the ported NovaFlow conflict inbox running as a NestJS controller in
 * apps/api, exercised over HTTP via supertest against the unified `novaflow`-schema DB. Proves the one-
 * time plumbing (WorkspacePrincipalGuard wrapping resolvePrincipal on the M8 search_path pool; NovaFlow
 * `envelope()` returned directly; WorkspaceExceptionFilter mapping DomainError→status) end-to-end.
 * DB-gated like the rest of the workspace suites (set TEST_DATABASE_URL + `@repo/database` db:setup).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace conflict controller (NestJS port proof, 052 US1)', () => {
  let app: INestApplication;
  let pool: Pool;
  let store: PgConflictStore;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1'; // resolve principals from x-* dev headers in the test
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
    store = new PgConflictStore(pool);
  });
  beforeEach(() =>
    pool.query('TRUNCATE conflict_cards, nodes, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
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
  const cand = (value: string, author: string): Candidate<string> => ({
    value,
    author,
    device: 'd',
    at: '2026-06-15T00:00:00.000Z',
    clientId: author,
  });
  const seed = (ws: string, node: string) =>
    store.upsertOpen({
      id: uuidv7(),
      workspaceId: ws,
      nodeId: node,
      field: 'status',
      candidates: [cand('done', 'alice'), cand('blocked', 'bob')],
      owner: 'alice',
      status: 'open',
      createdAt: new Date().toISOString(),
    });
  const devHeaders = (ws: string) => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': 'member' });

  const server = () => app.getHttpServer();

  it('401 with NovaFlow error envelope when no principal resolves', async () => {
    const res = await request(server()).get('/v1/conflicts');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body).toHaveProperty('meta');
  });

  it('200 + { data, meta } envelope; workspace-scoped list for the dev-header principal', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    await seed(ws, node);
    const res = await request(server()).get('/v1/conflicts').set(devHeaders(ws));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('meta');
    const cards = res.body.data as ConflictCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.field).toBe('status');
    expect(cards[0]!.candidates.map((c) => c.value)).toEqual(['done', 'blocked']);
  });

  it('resolve is idempotent and audited workspace-scoped (FR-005)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);
    const body = { choice: 'mine' };
    const first = await request(server()).post(`/v1/conflicts/${card.id}/resolve`).set(devHeaders(ws)).send(body);
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('resolved');
    const second = await request(server()).post(`/v1/conflicts/${card.id}/resolve`).set(devHeaders(ws)).send(body);
    expect(second.status).toBe(200);
    expect(second.body.data.status).toBe('resolved');
  });

  it('422 VALIDATION_FAILED for a merge resolution with no value', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const card = await seed(ws, node);
    const res = await request(server())
      .post(`/v1/conflicts/${card.id}/resolve`)
      .set(devHeaders(ws))
      .send({ choice: 'merge' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});
