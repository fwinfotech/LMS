import { FakeBillingAdapter, type ProviderEvent } from '@repo/billing';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INVARIANT: billing-webhook-signature (060 SC-002, SC-013).
 *
 * An unsigned/forged provider event changes 0 subscription state and returns a typed SIGNATURE_INVALID
 * error (never a 500). A correctly-signed event applies exactly once.
 */
describe.skipIf(!hasTestDb)('INVARIANT billing-webhook-signature (SC-002/013)', () => {
  let pool: Pool;
  let app: FastifyInstance;
  const secret = 'whsec_test';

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

  const event = (ws: string): ProviderEvent => ({
    provider: 'stripe',
    eventId: 'evt_1',
    type: 'subscription.updated',
    workspaceId: ws,
    sequence: 1,
    subscription: {
      providerSubscriptionId: 'sub_1',
      planTier: 'pro',
      status: 'active',
      currentPeriodStart: new Date(0).toISOString(),
      currentPeriodEnd: new Date(1000).toISOString(),
      seats: 10,
    },
  });

  const subCount = async () =>
    Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE type='Subscription' AND deleted IS NULL`)).rows[0]!.n);

  it('an UNSIGNED event is rejected SIGNATURE_INVALID and changes 0 state (no 500)', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(event(ws)),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('SIGNATURE_INVALID');
    expect(await subCount()).toBe(0);
  });

  it('a FORGED signature is rejected SIGNATURE_INVALID and changes 0 state (no 500)', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
      payload: JSON.stringify(event(ws)),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('SIGNATURE_INVALID');
    expect(await subCount()).toBe(0);
  });

  it('a correctly SIGNED event applies exactly once', async () => {
    const ws = await newWs();
    const raw = JSON.stringify(event(ws));
    const sig = new FakeBillingAdapter(secret).sign(raw, '1');
    const post = () =>
      app.inject({ method: 'POST', url: '/v1/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, payload: raw });

    const r1 = await post();
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data.applied).toBe(true);
    // Replay the same signed event → still exactly one subscription, idempotent.
    await post();
    expect(await subCount()).toBe(1);
    const events = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM provider_events`);
    expect(Number(events.rows[0]!.n)).toBe(1);
  });
});
