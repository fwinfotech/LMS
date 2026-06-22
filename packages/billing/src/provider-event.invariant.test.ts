import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { ProviderEvent } from './billing-port';
import { makeBillingHarness } from './test-support';

/**
 * INVARIANT: provider-event-exactly-once / no-stale-regression (060 SC-002, Art. VI).
 *
 * A provider event applied twice (same provider event id) yields exactly ONE state change; an
 * out-of-order/older event (lower sequence) never regresses the subscription to a stale state.
 */
describe.skipIf(!hasTestDb)('INVARIANT provider-event-exactly-once / no-stale-regression (SC-002)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  const event = (ws: string, eventId: string, overrides: Partial<ProviderEvent> = {}): ProviderEvent => ({
    provider: 'stripe',
    eventId,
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
    ...overrides,
  });

  it('the same provider event id applies exactly once (replay = +0 state changes)', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    await subscriptions.applyEvent(event(ws, 'evt_1'));
    await subscriptions.applyEvent(event(ws, 'evt_1')); // replay
    await subscriptions.applyEvent(event(ws, 'evt_1')); // replay again

    const view = await subscriptions.get(ws);
    expect(view.planTier).toBe('pro');
    // Exactly one provider_events row recorded the application.
    const { rows } = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM provider_events`);
    expect(Number(rows[0]!.n)).toBe(1);
    // Exactly one Subscription node exists.
    const subs = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM nodes WHERE type='Subscription' AND deleted IS NULL`);
    expect(Number(subs.rows[0]!.n)).toBe(1);
  });

  it('an OLDER (lower-sequence) event never regresses the subscription to a stale state', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    // Newer event upgrades to business at sequence 5.
    await subscriptions.applyEvent(
      event(ws, 'evt_new', {
        sequence: 5,
        subscription: {
          providerSubscriptionId: 'sub_1',
          planTier: 'business',
          status: 'active',
          currentPeriodStart: new Date(0).toISOString(),
          currentPeriodEnd: new Date(1000).toISOString(),
          seats: 50,
        },
      }),
    );
    expect((await subscriptions.get(ws)).planTier).toBe('business');

    // An older event (sequence 2) arrives late — must NOT roll back to pro.
    await subscriptions.applyEvent(
      event(ws, 'evt_old', {
        sequence: 2,
        subscription: {
          providerSubscriptionId: 'sub_1',
          planTier: 'pro',
          status: 'active',
          currentPeriodStart: new Date(0).toISOString(),
          currentPeriodEnd: new Date(1000).toISOString(),
          seats: 10,
        },
      }),
    );
    expect((await subscriptions.get(ws)).planTier).toBe('business');
  });

  it('a payment.failed event moves the subscription to past_due (grace), not canceled', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    await subscriptions.applyEvent(event(ws, 'evt_a', { sequence: 1 }));
    await subscriptions.applyEvent(event(ws, 'evt_b', { type: 'payment.failed', sequence: 2 }));
    expect((await subscriptions.get(ws)).status).toBe('past_due');
  });

  it('a subscription.canceled event reverts the workspace to free', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    await subscriptions.applyEvent(event(ws, 'evt_a', { sequence: 1 }));
    await subscriptions.applyEvent(event(ws, 'evt_c', { type: 'subscription.canceled', sequence: 2 }));
    const view = await subscriptions.get(ws);
    expect(view.planTier).toBe('free');
    expect(view.status).toBe('canceled');
  });
});
