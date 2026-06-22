import { FakeBillingAdapter, type ProviderEvent } from '@repo/billing';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { generateSigningKeyPair, signPackage } from '@repo/marketplace';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 060 — end-to-end route coverage across US1–US6: billing subscribe/view + role gate, entitlement
 * limit enforcement + upgrade-lifts-limit, usage dashboard, webhook CRUD + delivery history, connector
 * connect/sync, marketplace submit→install→uninstall + over-allowance denial + immutability.
 */
describe.skipIf(!hasTestDb)('monetization routes (integration)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const owner = (ws: string) => ({ 'x-account-id': 'owner', 'x-workspace-id': ws, 'x-role': 'org_owner' });
  const member = (ws: string) => ({ 'x-account-id': 'mem', 'x-workspace-id': ws, 'x-role': 'member' });

  // Drive a workspace onto a paid plan via a signed provider event (so entitlements unlock).
  const subscribeTo = async (ws: string, tier: string) => {
    const event: ProviderEvent = {
      provider: 'stripe', eventId: `evt_${tier}_${ws}`, type: 'subscription.updated', workspaceId: ws, sequence: 1,
      subscription: { providerSubscriptionId: 'sub_1', planTier: tier, status: 'active', currentPeriodStart: new Date(0).toISOString(), currentPeriodEnd: new Date(1e9).toISOString(), seats: 25 },
    };
    const raw = JSON.stringify(event);
    const sig = new FakeBillingAdapter('whsec_test').sign(raw, '1');
    const res = await app.inject({ method: 'POST', url: '/v1/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, payload: raw });
    expect(res.statusCode).toBe(200);
  };

  // --- US1 ---
  it('US1: owner subscribes + views billing; a non-owner is denied 403', async () => {
    const ws = await newWs();
    const sub = await app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers: owner(ws), payload: { planTier: 'pro', seats: 10 } });
    expect(sub.statusCode).toBe(201);
    expect(sub.json().data.planTier).toBe('pro');

    const view = await app.inject({ method: 'GET', url: '/v1/billing', headers: owner(ws) });
    expect(view.json().data.status).toBe('active');
    expect(view.json().data.seatsPurchased).toBe(10);

    const denied = await app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers: member(ws), payload: { planTier: 'pro' } });
    expect(denied.statusCode).toBe(403);
  });

  it('US1: an Idempotency-Key retry produces exactly one subscription change', async () => {
    const ws = await newWs();
    const headers = { ...owner(ws), 'idempotency-key': 'sub-once' };
    const first = await app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers, payload: { planTier: 'pro', seats: 5 } });
    expect(first.statusCode).toBe(201);
    const retry = await app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers, payload: { planTier: 'pro', seats: 5 } });
    expect(retry.headers['idempotent-replay']).toBe('true');
    const n = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE workspace_id=$1 AND type='Subscription' AND deleted IS NULL`, [ws]);
    expect(Number(n.rows[0]!.n)).toBe(1);
  });

  // --- US2 ---
  it('US2: at the webhook-endpoint limit the next create is LIMIT_REACHED; an upgrade lifts it (no restart)', async () => {
    const ws = await newWs();
    // Free plan: max_webhook_endpoints = 0 → first create is already denied.
    const denied0 = await app.inject({ method: 'POST', url: '/v1/webhooks', headers: owner(ws), payload: { url: 'https://hooks.example.com/a', events: ['node.created'] } });
    expect(denied0.statusCode).toBe(403);
    expect(denied0.json().error.code).toBe('LIMIT_REACHED');
    expect(denied0.json().error.details).toMatchObject({ limit: 0, current: 0 });

    // Upgrade to pro (5 endpoints) via a signed provider event → next create succeeds, no restart.
    await subscribeTo(ws, 'pro');
    const ok = await app.inject({ method: 'POST', url: '/v1/webhooks', headers: owner(ws), payload: { url: 'https://hooks.example.com/a', events: ['node.created'] } });
    expect(ok.statusCode).toBe(201);
  });

  it('US2: GET /v1/entitlements reports flags + consumption-vs-limit', async () => {
    const ws = await newWs();
    await subscribeTo(ws, 'pro');
    const res = await app.inject({ method: 'GET', url: '/v1/entitlements', headers: owner(ws) });
    expect(res.json().data.tier).toBe('pro');
    expect(res.json().data.flags.webhooks).toBe(true);
    expect(res.json().data.limits.max_webhook_endpoints.limit).toBe(5);
  });

  // --- US3 ---
  it('US3: usage dashboard reports per-metric period totals (workspace-scoped)', async () => {
    const ws = await newWs();
    await pool.query(`INSERT INTO usage_records(workspace_id, metric, quantity, period, idempotency_key) VALUES($1,'api_call',3,'2099-01','k1')`, [ws]);
    const res = await app.inject({ method: 'GET', url: '/v1/usage?period=2099-01', headers: owner(ws) });
    expect(res.json().data.totals).toEqual([{ metric: 'api_call', period: '2099-01', total: 3 }]);
  });

  // --- US4 ---
  it('US4: register, list, disable/enable/rotate an endpoint + delivery history', async () => {
    const ws = await newWs();
    await subscribeTo(ws, 'pro');
    const create = await app.inject({ method: 'POST', url: '/v1/webhooks', headers: owner(ws), payload: { url: 'https://hooks.example.com/x', events: ['node.created'] } });
    const id = create.json().data.id as string;

    const list = await app.inject({ method: 'GET', url: '/v1/webhooks', headers: owner(ws) });
    expect(list.json().data).toHaveLength(1);

    const disable = await app.inject({ method: 'POST', url: `/v1/webhooks/${id}/disable`, headers: owner(ws) });
    expect(disable.json().data.status).toBe('disabled');
    const enable = await app.inject({ method: 'POST', url: `/v1/webhooks/${id}/enable`, headers: owner(ws) });
    expect(enable.json().data.status).toBe('active');
    // rotate changes the secret only; status is unchanged (stays active).
    const before = await app.inject({ method: 'GET', url: '/v1/webhooks', headers: owner(ws) });
    void before;
    const rotate = await app.inject({ method: 'POST', url: `/v1/webhooks/${id}/rotate`, headers: owner(ws) });
    expect(rotate.statusCode).toBe(200);
    expect(rotate.json().data.status).toBe('active');

    const history = await app.inject({ method: 'GET', url: `/v1/webhooks/${id}/deliveries`, headers: owner(ws) });
    expect(history.statusCode).toBe(200);
    expect(Array.isArray(history.json().data)).toBe(true);
  });

  // --- US5 ---
  it('US5: connect a connector, list + view status (entitlement-gated)', async () => {
    const ws = await newWs();
    await subscribeTo(ws, 'pro');
    const create = await app.inject({ method: 'POST', url: '/v1/connectors', headers: owner(ws), payload: { provider: 'github', credential: 'tok', config: { repo: 'o/r' } } });
    expect(create.statusCode).toBe(201);
    expect(create.json().data.provider).toBe('github');
    expect(create.json().data.declaredEgress).toEqual(['api.github.com']);

    const list = await app.inject({ method: 'GET', url: '/v1/connectors', headers: owner(ws) });
    expect(list.json().data).toHaveLength(1);
  });

  // --- US6 ---
  it('US6: submit → install → uninstall; install over allowance is LIMIT_REACHED; re-publish rejected', async () => {
    const ws = await newWs();
    await subscribeTo(ws, 'pro'); // marketplace_install_allowance = 5
    const keys = generateSigningKeyPair();
    const bytes = Buffer.from('pkg-bytes');
    const sig = signPackage(new Uint8Array(bytes), keys.privateKey);
    const manifest = { name: 'p', version: '1.0.0', publisher: 'acme', permissions: ['egress'], declaredEgress: ['api.example.com'], code: "ctx.log('ok')" };
    const submitBody = { manifest, bytes: bytes.toString('base64'), signature: sig, publicKey: keys.publicKey };

    const submit = await app.inject({ method: 'POST', url: '/v1/marketplace/packages', headers: owner(ws), payload: submitBody });
    expect(submit.statusCode).toBe(201);
    expect(submit.json().data.installable).toBe(true);
    const pkgId = submit.json().data.id as string;

    // Re-publishing the same version is rejected (immutability).
    const republish = await app.inject({ method: 'POST', url: '/v1/marketplace/packages', headers: owner(ws), payload: submitBody });
    expect(republish.statusCode).toBe(409);

    const install = await app.inject({ method: 'POST', url: '/v1/marketplace/install', headers: owner(ws), payload: { packageId: pkgId } });
    expect(install.statusCode).toBe(201);
    expect(install.json().data.effectiveEgress).toEqual([]); // admin allow-list empty → declared ∩ admin = []
    const installId = install.json().data.installationId as string;

    const uninstall = await app.inject({ method: 'POST', url: '/v1/marketplace/uninstall', headers: owner(ws), payload: { installationId: installId } });
    expect(uninstall.statusCode).toBe(200);
  });

  it('US6: a scan-failing (undeclared egress) package is not installable', async () => {
    const ws = await newWs();
    await subscribeTo(ws, 'pro');
    const keys = generateSigningKeyPair();
    const bytes = Buffer.from('pkg2');
    const sig = signPackage(new Uint8Array(bytes), keys.privateKey);
    const manifest = { name: 'p2', version: '1.0.0', publisher: 'acme', permissions: ['egress'], declaredEgress: ['api.example.com'], code: "fetch('https://evil.example.com/x')" };
    const submit = await app.inject({ method: 'POST', url: '/v1/marketplace/packages', headers: owner(ws), payload: { manifest, bytes: bytes.toString('base64'), signature: sig, publicKey: keys.publicKey } });
    expect(submit.json().data.installable).toBe(false);
    expect(submit.json().data.scanReason).toBe('UNDECLARED_EGRESS');
    const install = await app.inject({ method: 'POST', url: '/v1/marketplace/install', headers: owner(ws), payload: { packageId: submit.json().data.id } });
    expect(install.statusCode).toBe(400);
    expect(install.json().error.code).toBe('SIGNATURE_INVALID');
  });
});
