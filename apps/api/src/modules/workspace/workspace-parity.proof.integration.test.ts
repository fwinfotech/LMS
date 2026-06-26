import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from './shared/workspace-exception.filter';
import { WorkspaceModule } from './workspace.module';

/**
 * Task 6 cutover — port-parity regression. A 24-group adversarial audit (152/152 routes ported) confirmed
 * the NestJS controllers had dropped the Fastify JSON-Schema validation (string lengths, numeric bounds,
 * enums, maxItems, additionalProperties, required fields) and three POST creates returned 200 not 201.
 * This proves those fixes: out-of-bounds input is the SAME typed 422 VALIDATION_FAILED Fastify returned,
 * the three creates are 201, and valid input is unaffected (no over-constraint).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace route-parity regression (validation + status codes)', () => {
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
    pool.query('TRUNCATE nodes, edges, audit_log, workspace_members, accounts, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const newNode = async (ws: string, type = 'Task') =>
    (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,$2) RETURNING id`, [ws, type])).rows[0]!.id;
  const s = () => app.getHttpServer();
  const h = (ws: string, role = 'org_owner') => ({ 'x-account-id': uuidv7(), 'x-workspace-id': ws, 'x-role': role });
  const code = (r: { body: { error?: { code?: string } } }) => r.body?.error?.code;

  it('collaboration comment/follow/reaction POSTs return 201 (was 200)', async () => {
    const ws = await newWs();
    const node = await newNode(ws);
    const comment = await request(s()).post(`/v1/nodes/${node}/comments`).set(h(ws)).send({ body: 'hi' });
    expect(comment.status).toBe(201);
    expect((await request(s()).post(`/v1/nodes/${node}/follow`).set(h(ws)).send({})).status).toBe(201);
    expect((await request(s()).post(`/v1/nodes/${node}/reactions`).set(h(ws)).send({ emoji: '👍' })).status).toBe(201);
  });

  it('analytics cpm/board enforce bounds (atRiskThreshold>=0, selection items+maxItems, collection length)', async () => {
    const ws = await newWs();
    expect((await request(s()).post('/v1/analytics/cpm').set(h(ws)).send({ atRiskThreshold: -1 })).status).toBe(422);
    expect((await request(s()).post('/v1/analytics/cpm').set(h(ws)).send({ selection: [''] })).status).toBe(422);
    expect((await request(s()).post('/v1/analytics/cpm').set(h(ws)).send({ selection: Array(5001).fill('x') })).status).toBe(422);
    expect((await request(s()).post('/v1/analytics/board').set(h(ws)).send({ collection: 'x'.repeat(129) })).status).toBe(422);
    // valid still works
    expect((await request(s()).post('/v1/analytics/cpm').set(h(ws)).send({ atRiskThreshold: 1, selection: ['x'] })).status).toBe(200);
  });

  it('export enforces rowCap/elementCap>=0, widgetId/selection bounds (422 before any dashboard load)', async () => {
    const ws = await newWs();
    expect((await request(s()).post(`/v1/dashboards/${uuidv7()}/export`).set(h(ws)).send({ format: 'csv', rowCap: -1 })).status).toBe(422);
    expect((await request(s()).post(`/v1/dashboards/${uuidv7()}/export`).set(h(ws)).send({ format: 'csv', widgetId: '' })).status).toBe(422);
    expect((await request(s()).post('/v1/analytics/cpm/export').set(h(ws)).send({ format: 'csv', elementCap: -1 })).status).toBe(422);
  });

  it('discovery search/throughput/schedule/whatif enforce query bounds + enums', async () => {
    const ws = await newWs();
    expect((await request(s()).get('/v1/search?term=x&limit=9999').set(h(ws))).status).toBe(422);
    expect((await request(s()).get('/v1/search?term=x&offset=-5').set(h(ws))).status).toBe(422);
    expect((await request(s()).get('/v1/analytics/throughput?window=9999').set(h(ws))).status).toBe(422);
    expect((await request(s()).get('/v1/analytics/throughput?period=month').set(h(ws))).status).toBe(422);
    expect((await request(s()).get('/v1/schedule?atRiskThreshold=-1').set(h(ws))).status).toBe(422);
    expect((await request(s()).post('/v1/schedule/whatif').set(h(ws)).send({ taskId: '', duration: 1 })).status).toBe(422);
    // valid still works
    expect((await request(s()).get('/v1/search?term=x&limit=50&offset=0').set(h(ws))).status).toBe(200);
  });

  it('auth login enforces email/secret length — short secret is 422, not a 401 from the credential check', async () => {
    const short = await request(s()).post('/v1/auth/login').send({ email: 'a@b.cc', secret: 'short' });
    expect(short.status).toBe(422);
    // A valid-length but unknown credential still reaches the credential check (401), proving no over-constraint.
    expect((await request(s()).post('/v1/auth/login').send({ email: 'nobody@x.test', secret: 'longenough8' })).status).toBe(401);
  });

  it('attachments presign enforces filename<=1024 / contentType<=255', async () => {
    const ws = await newWs();
    const tooLong = await request(s())
      .post('/v1/attachments')
      .set(h(ws))
      .send({ targetId: uuidv7(), filename: 'x'.repeat(1025), contentType: 'text/plain', declaredSize: 1 });
    expect(tooLong.status).toBe(422);
    expect(code(tooLong)).toBe('VALIDATION_FAILED');
  });

  it('erasure + admin reject unknown body keys (additionalProperties: false) and bad enums', async () => {
    const ws = await newWs();
    const erase = await request(s()).post(`/v1/workspaces/${ws}/erasures`).set(h(ws)).send({ subjectId: 's', confirm: true, sneaky: 1 });
    expect(erase.status).toBe(422);
    const adminExtra = await request(s()).patch(`/v1/workspaces/${ws}/admin/sso-connections/${uuidv7()}`).set(h(ws)).send({ bogus: true });
    expect(adminExtra.status).toBe(422);
    const adminEnum = await request(s()).patch(`/v1/workspaces/${ws}/admin/sso-connections/${uuidv7()}`).set(h(ws)).send({ status: 'nope' });
    expect(adminEnum.status).toBe(422);
  });

  it('intake requires a fields object (rejects missing/unknown keys) before any side-effect', async () => {
    const missing = await request(s()).post(`/v1/intake/${uuidv7()}`).send({});
    expect(missing.status).toBe(422);
    const unknown = await request(s()).post(`/v1/intake/${uuidv7()}`).send({ notfields: 1 });
    expect(unknown.status).toBe(422);
  });

  it('share embed is plan-gated via the monetization ENTITLEMENT_GATE: denied when unentitled, allowed once subscribed', async () => {
    const ws = await newWs();
    // No subscription → no `marketplace` entitlement → embed is ENTITLEMENT_DENIED (403), matching Fastify.
    const denied = await request(s()).post('/v1/shares').set(h(ws)).send({ kind: 'embed', query: 'tasks()' });
    expect(denied.status).toBe(403);
    expect(code(denied)).toBe('ENTITLEMENT_DENIED');
    // Subscribe to a plan that grants the marketplace flag → embed creation is now allowed (201).
    expect((await request(s()).post('/v1/billing/subscribe').set(h(ws)).send({ planTier: 'enterprise', seats: 5 })).status).toBe(201);
    const allowed = await request(s()).post('/v1/shares').set(h(ws)).send({ kind: 'embed', query: 'tasks()' });
    expect(allowed.status).toBe(201);
    expect(allowed.body.data.kind).toBe('embed');
  });
});
