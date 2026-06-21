/**
 * T038 (US3, SC-004/SC-005/FR-004…FR-006): the BillingTrialSweeper converts (plan+payment)
 * or lapses (else) a due trial; entitlements update; re-run does not double-apply; an ACTIVE
 * sub past its period rolls over (issues an invoice); a "system" actor; heartbeat assertion.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
} from './helpers.js';
import { BillingTrialSweeper } from '../src/billing/billing-trial.sweeper.js';
import { getEntitlements } from './billing-helpers.js';
import { seedPaymentMethod, seedSubscription } from './billing-helpers.js';

describe('US3 — trial / period transitions (T038)', () => {
  let h: Harness;
  let sweeper: BillingTrialSweeper;

  beforeAll(async () => {
    h = await createHarness();
    sweeper = h.app.get(BillingTrialSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a TRIALING sub past trial end WITH plan + payment → ACTIVE (system actor)', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() - 3600_000),
    });
    await seedPaymentMethod(h, org, sub.id);

    await sweeper.sweep();
    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.status).toBe('ACTIVE');

    const ent = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(ent.body['features']).toContain('recording');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'subscription.trial_converted',
    });
    expect(events.length).toBe(1);
    expect(events[0]?.actorType).toBe('SYSTEM');

    // Re-run is idempotent (no double-apply).
    await sweeper.sweep();
    const again = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'subscription.trial_converted',
    });
    expect(again.length).toBe(1);
  });

  it('a TRIALING sub past trial end WITHOUT payment → LAPSED (system actor)', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() - 3600_000),
    });
    await sweeper.sweep();
    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.status).toBe('LAPSED');
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'subscription.trial_lapsed',
    });
    expect(events.length).toBe(1);
    expect(events[0]?.actorType).toBe('SYSTEM');
  });

  it('an ACTIVE sub past its period rolls over and issues an invoice', async () => {
    const org = await createOrgWithOwner(h);
    const periodEnd = new Date(Date.now() - 3600_000);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'ACTIVE',
      currentPeriodStart: new Date(Date.now() - 31 * 86_400_000),
      currentPeriodEnd: periodEnd,
    });
    await sweeper.sweep();
    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.currentPeriodEnd?.getTime()).toBeGreaterThan(periodEnd.getTime());
    const rolled = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'period.rolled_over',
    });
    expect(rolled.length).toBe(1);
    const invoices = await h.prisma.invoice.findMany({
      where: { organizationId: org.orgId },
    });
    expect(invoices.length).toBeGreaterThanOrEqual(1);
  });

  it('sweep() returns a heartbeat-shaped result (missed-tick detectable, P0)', async () => {
    const result = await sweeper.sweep();
    expect(result).toHaveProperty('converted');
    expect(result).toHaveProperty('lapsed');
    expect(result).toHaveProperty('rolledOver');
    expect(result).toHaveProperty('grantsExpired');
  });
});
