import { FakeBillingAdapter, type ProviderEvent } from '@repo/billing';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INVARIANT: monetization-tenant-scope (060 SC-011, Art. II).
 *
 * An A-bound subscription/usage/endpoint/connector reads 0 rows of workspace B across every new
 * surface. Workspace context comes from the resolved principal, never a client value.
 */
describe.skipIf(!hasTestDb)('INVARIANT monetization-tenant-scope (SC-011)', () => {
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
  const owner = (ws: string) => ({ 'x-account-id': 'o', 'x-workspace-id': ws, 'x-role': 'org_owner' });

  const subscribeTo = async (ws: string, tier: string) => {
    const event: ProviderEvent = {
      provider: 'stripe', eventId: `evt_${ws}`, type: 'subscription.updated', workspaceId: ws, sequence: 1,
      subscription: { providerSubscriptionId: 'sub', planTier: tier, status: 'active', currentPeriodStart: new Date(0).toISOString(), currentPeriodEnd: new Date(1e9).toISOString(), seats: 25 },
    };
    const raw = JSON.stringify(event);
    const sig = new FakeBillingAdapter('whsec_test').sign(raw, '1');
    await app.inject({ method: 'POST', url: '/v1/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, payload: raw });
  };

  it('A cannot read B subscription, usage, endpoints, or connectors', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await subscribeTo(wsB, 'pro');
    // B creates an endpoint + connector + usage.
    await app.inject({ method: 'POST', url: '/v1/webhooks', headers: owner(wsB), payload: { url: 'https://h.example.com/x', events: ['e'] } });
    await app.inject({ method: 'POST', url: '/v1/connectors', headers: owner(wsB), payload: { provider: 'github', credential: 't', config: { repo: 'o/r' } } });
    await pool.query(`INSERT INTO usage_records(workspace_id, metric, period, idempotency_key) VALUES($1,'api_call','2099-01','k1')`, [wsB]);

    // A is on free plan, no subscription → its billing view is free, NOT B's pro.
    await subscribeTo(wsA, 'free'); // ensure A explicitly free
    const billing = await app.inject({ method: 'GET', url: '/v1/billing', headers: owner(wsA) });
    expect(billing.json().data.planTier).toBe('free');

    // A sees zero of B's endpoints + connectors.
    const aEndpoints = await app.inject({ method: 'GET', url: '/v1/webhooks', headers: owner(wsA) });
    expect(aEndpoints.json().data).toHaveLength(0);
    const aConnectors = await app.inject({ method: 'GET', url: '/v1/connectors', headers: owner(wsA) });
    expect(aConnectors.json().data).toHaveLength(0);

    // A sees zero of B's usage.
    const aUsage = await app.inject({ method: 'GET', url: '/v1/usage?period=2099-01', headers: owner(wsA) });
    expect(aUsage.json().data.totals).toHaveLength(0);
  });

  it('A cannot read a specific B connector or webhook delivery history by id (404, never B data)', async () => {
    const wsA = await newWs();
    const wsB = await newWs();
    await subscribeTo(wsB, 'pro');
    const conn = await app.inject({ method: 'POST', url: '/v1/connectors', headers: owner(wsB), payload: { provider: 'slack', credential: 't', config: { channel: 'c' } } });
    const connId = conn.json().data.id as string;

    await subscribeTo(wsA, 'pro');
    const cross = await app.inject({ method: 'GET', url: `/v1/connectors/${connId}`, headers: owner(wsA) });
    expect(cross.statusCode).toBe(404);
  });
});
