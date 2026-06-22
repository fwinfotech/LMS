import { MONETIZATION_AUDIT_ACTIONS } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeBillingHarness } from './test-support';

/**
 * 060 T026 — DB-backed subscription lifecycle: subscribe → active → past-due (grace) → canceled →
 * free, each transition with an audit entry (US1).
 */
describe.skipIf(!hasTestDb)('SubscriptionService lifecycle (integration)', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  const auditCount = async (ws: string, action: string) =>
    Number(
      (await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM audit_log WHERE workspace_id=$1 AND action=$2`, [ws, action]))
        .rows[0]!.n,
    );

  it('a workspace with no subscription resolves to the free plan', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    const view = await subscriptions.get(ws);
    expect(view.planTier).toBe('free');
    expect(view.status).toBe('free');
    expect(view.providerSubscriptionId).toBeNull();
  });

  it('subscribe → active records a durable node + an audit entry', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    const view = await subscriptions.subscribe(ws, 'owner', 'pro', 10);
    expect(view.planTier).toBe('pro');
    expect(view.status).toBe('active');
    expect(view.seatsPurchased).toBe(10);
    expect(await auditCount(ws, MONETIZATION_AUDIT_ACTIONS.subscriptionChanged)).toBe(1);
  });

  it('full lifecycle subscribe → active → past-due → canceled → free, each audited', async () => {
    const { subscriptions } = makeBillingHarness(pool);
    const ws = await newWs();
    await subscriptions.subscribe(ws, 'owner', 'pro', 10);

    // Provider reports a payment failure → past-due.
    await subscriptions.applyEvent({
      provider: 'stripe',
      eventId: 'evt_fail',
      type: 'payment.failed',
      workspaceId: ws,
      sequence: 1,
      subscription: {
        providerSubscriptionId: 'sub_x',
        planTier: 'pro',
        status: 'past_due',
        currentPeriodStart: new Date(0).toISOString(),
        currentPeriodEnd: new Date(1000).toISOString(),
        seats: 10,
      },
    });
    expect((await subscriptions.get(ws)).status).toBe('past_due');

    // Cancel → free.
    const canceled = await subscriptions.cancel(ws, 'owner');
    expect(canceled.planTier).toBe('free');
    expect(canceled.status).toBe('canceled');

    expect(await auditCount(ws, MONETIZATION_AUDIT_ACTIONS.subscriptionChanged)).toBeGreaterThanOrEqual(2);
    expect(await auditCount(ws, MONETIZATION_AUDIT_ACTIONS.providerEventApplied)).toBe(1);
  });

  it('refuses purchasing fewer seats than are in use (FR-008)', async () => {
    const { subscriptions } = makeBillingHarness(pool, async () => 5);
    const ws = await newWs();
    await expect(subscriptions.subscribe(ws, 'owner', 'pro', 3)).rejects.toThrow(/seats/i);
  });
});
