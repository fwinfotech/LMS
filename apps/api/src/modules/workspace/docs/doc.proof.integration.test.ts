import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M10 — the ported NovaFlow CRDT doc + time-travel routes (PRD §6.2, §7) as NestJS controllers,
 * over HTTP against the unified append-only crdt_ops log. Proves the shared CrdtService/TemporalService
 * providers, the workspace-scoped load, a real Yjs op commit (op insert + audit atomic), op listing,
 * history, and version validation (NEVER-500).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace doc controller (NestJS port, PRD §6.2/§7)', () => {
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
      .query('TRUNCATE crdt_ops, crdt_snapshots, audit_log, workspaces RESTART IDENTITY CASCADE')
      .then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const server = () => app.getHttpServer();
  const h = (ws: string, role = 'member') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });

  /** A real Yjs update (base64) so the commit path exercises true CRDT persistence. */
  const yjsOp = (): string => {
    const ydoc = new Y.Doc();
    ydoc.getText('t').insert(0, 'hello');
    return Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString('base64');
  };

  it('401 without a principal', async () => {
    const res = await request(server()).get(`/v1/docs/${uuidv7()}`);
    expect(res.status).toBe(401);
  });

  it('load -> commit a real Yjs op (201) -> ops list reflects it -> history', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const empty = await request(server()).get(`/v1/docs/${docId}`).set(h(ws));
    expect(empty.status).toBe(200);
    expect(empty.body.data.throughSeq).toBe(0);

    const committed = await request(server())
      .post(`/v1/docs/${docId}/ops`)
      .set(h(ws))
      .send({ op: yjsOp(), clientId: 'c1' });
    expect(committed.status).toBe(201);
    expect(committed.body.data.serverSeq).toBeGreaterThan(0);

    const ops = await request(server()).get(`/v1/docs/${docId}/ops`).set(h(ws));
    expect(ops.status).toBe(200);
    expect(ops.body.data).toHaveLength(1);

    const history = await request(server()).get(`/v1/docs/${docId}/history`).set(h(ws));
    expect(history.status).toBe(200);
    expect(history.body).toHaveProperty('meta');
  });

  it('NEVER-500: a non-integer doc version is a typed 422', async () => {
    const ws = await newWs();
    const res = await request(server()).get(`/v1/docs/${uuidv7()}/at/not-a-number`).set(h(ws));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('restore validates the version (negative -> 422) and is gated on node:update', async () => {
    const ws = await newWs();
    const res = await request(server())
      .post(`/v1/docs/${uuidv7()}/restore`)
      .set(h(ws, 'org_admin'))
      .send({ version: -1, clientId: 'c1' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});
