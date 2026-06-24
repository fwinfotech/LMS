import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WorkspaceExceptionFilter } from '../shared/workspace-exception.filter';
import { WorkspaceModule } from '../workspace.module';

/**
 * Task 6 / M11 (the finale) — the ported NovaFlow monetization routes (060). Proves billing subscribe/
 * change/cancel/get (behind the BillingPort fake), the entitlement + usage reads, the webhook endpoint
 * lifecycle + dispatch, connector create/list, marketplace listing, and the PUBLIC signed billing webhook's
 * security gate: a forged/unsigned event is a typed SIGNATURE_INVALID (400) with ZERO state change (FR-003).
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace monetization controllers (NestJS port, 060)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true }); // the billing webhook verifies over raw bytes
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new WorkspaceExceptionFilter());
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool
      .query('TRUNCATE nodes, edges, audit_log, workspace_members, webhook_deliveries, idempotency_keys, workspaces RESTART IDENTITY CASCADE')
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

  it('billing: subscribe (201) -> get (200) -> change-plan (200) -> cancel (200)', async () => {
    const ws = await newWs();
    const sub = await request(server()).post('/v1/billing/subscribe').set(h(ws)).send({ planTier: 'pro', seats: 3 });
    expect(sub.status).toBe(201);
    expect((await request(server()).get('/v1/billing').set(h(ws))).status).toBe(200);
    expect((await request(server()).post('/v1/billing/change-plan').set(h(ws)).send({ planTier: 'business', seats: 5 })).status).toBe(200);
    expect((await request(server()).post('/v1/billing/cancel').set(h(ws))).status).toBe(200);
  });

  it('entitlements + usage read the resolved plan grants', async () => {
    const ws = await newWs();
    const ent = await request(server()).get('/v1/entitlements').set(h(ws));
    expect(ent.status).toBe(200);
    expect(ent.body.data.tier).toBeTruthy();
    expect(ent.body.data.limits).toBeTruthy();
    expect((await request(server()).get('/v1/usage').set(h(ws))).status).toBe(200);
  });

  it('webhooks: create (201) -> list -> disable/enable/rotate (200) -> deliveries -> dispatch (200)', async () => {
    const ws = await newWs();
    await request(server()).post('/v1/billing/subscribe').set(h(ws)).send({ planTier: 'enterprise', seats: 5 }); // entitle webhooks
    const created = await request(server()).post('/v1/webhooks').set(h(ws)).send({ url: 'https://hook.test/x', events: ['node.created'] });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    expect((await request(server()).get('/v1/webhooks').set(h(ws))).body.data).toHaveLength(1);

    expect((await request(server()).post(`/v1/webhooks/${id}/disable`).set(h(ws))).body.data.status).toBe('disabled');
    expect((await request(server()).post(`/v1/webhooks/${id}/enable`).set(h(ws))).body.data.status).toBe('active');
    expect((await request(server()).post(`/v1/webhooks/${id}/rotate`).set(h(ws))).status).toBe(200);
    expect((await request(server()).get(`/v1/webhooks/${id}/deliveries`).set(h(ws))).status).toBe(200);
    expect((await request(server()).post('/v1/webhooks/dispatch').set(h(ws)).send({ eventType: 'node.created', logicalEventId: uuidv7(), data: {} })).status).toBe(200);

    // a non-http(s) webhook url is a typed 422
    expect((await request(server()).post('/v1/webhooks').set(h(ws)).send({ url: 'ftp://nope', events: [] })).status).toBe(422);
  });

  it('connectors: create (201) -> list -> get; marketplace packages list (200)', async () => {
    const ws = await newWs();
    await request(server()).post('/v1/billing/subscribe').set(h(ws)).send({ planTier: 'enterprise', seats: 5 }); // entitle connectors
    const created = await request(server()).post('/v1/connectors').set(h(ws)).send({ provider: 'github', credential: 'ghp_x', config: {} });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    expect((await request(server()).get('/v1/connectors').set(h(ws))).body.data).toHaveLength(1);
    expect((await request(server()).get(`/v1/connectors/${id}`).set(h(ws))).status).toBe(200);
    expect((await request(server()).get('/v1/marketplace/packages').set(h(ws))).status).toBe(200);
  });

  it('billing webhook (PUBLIC): a forged/unsigned event is a typed SIGNATURE_INVALID 400 with zero state change', async () => {
    const res = await request(server()).post('/v1/billing/webhook').set('Content-Type', 'application/json').send(JSON.stringify({ type: 'customer.subscription.updated' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SIGNATURE_INVALID');
    // No subscription state was created for any workspace by a forged event.
    expect((await pool.query<{ n: string }>(`SELECT count(*)::text n FROM nodes WHERE type='Subscription'`)).rows[0]!.n).toBe('0');
  });

  it('billing:manage is required — a plain member is forbidden 403', async () => {
    const ws = await newWs();
    expect((await request(server()).get('/v1/billing').set(h(ws, 'member'))).status).toBe(403);
  });
});
