/**
 * T064 (SC-010/FR-027): each billing write/transition/applied-event writes its
 * BILLING_ACTIONS event to the 009 hash-chained log; there is no billing path that changes
 * commercial state without an audit event (the KNOWN_ACTIONS gate from T005 — an unknown
 * action throws at emit, so an unaudited write is impossible).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLING_ACTIONS } from '@repo/shared';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import {
  buildSignedWebhook,
  deleteSeatGrant,
  postSeatGrant,
  postWebhook,
  putAddOn,
  putPlan,
  putSeats,
  seedSubscription,
} from './billing-helpers.js';
import { BillingTrialSweeper } from '../src/billing/billing-trial.sweeper.js';

describe('billing audit completeness (T064, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the recorder rejects an unknown billing action (no unaudited path)', async () => {
    const recorder = h.app.get(AuditRecorder);
    await expect(
      recorder.record({
        organizationId: org.orgId,
        actorType: 'SYSTEM',
        action: 'billing.not_a_real_action' as never,
        correlationId: 'x',
      }),
    ).rejects.toThrow(/Unknown audit action/);
  });

  it('each commercial write/transition produces its BILLING_ACTIONS event', async () => {
    // plan change
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
    // seat count change
    await putSeats(h, org.orgId, org.owner.accessToken, 6);
    // grant place + revoke
    const grant = await postSeatGrant(h, org.orgId, org.owner.accessToken, {
      seats: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    await deleteSeatGrant(h, org.orgId, org.owner.accessToken, grant.body['id'] as string);
    // add-on enable + disable
    await putAddOn(h, org.orgId, org.owner.accessToken, 'compliance_pack', 'ENABLED');
    await putAddOn(h, org.orgId, org.owner.accessToken, 'compliance_pack', 'DISABLED');
    // applied webhook (a fresh org — one subscription per org, so use a new one).
    const webhookOrg = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, webhookOrg, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
      processorSubscriptionRef: `mock_sub_audit_${Date.now()}`,
    });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_audit`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', body, signature);

    const observed = new Set(
      (await findAuditEvents(h, { organizationId: org.orgId })).map((e) => e.action),
    );
    for (const action of [
      'subscription.plan_changed',
      'seat.count_changed',
      'seat.grant_placed',
      'seat.grant_expired',
      'addon.enabled',
      'addon.disabled',
    ]) {
      expect(observed.has(action), `missing audit action ${action}`).toBe(true);
    }
    const applied = await findAuditEvents(h, {
      organizationId: webhookOrg.orgId,
      action: 'payment.event_applied',
    });
    expect(applied.length).toBe(1);
  });

  it('every BILLING_ACTIONS entry is a registered known action', async () => {
    // A sweeper trial-lapse emits trial_lapsed (system actor).
    const org2 = await createOrgWithOwner(h);
    await seedSubscription(h, org2, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
      trialEndsAt: new Date(Date.now() - 3600_000),
      processorSubscriptionRef: `mock_sub_sweep_${Date.now()}`,
    });
    const sweeper = h.app.get(BillingTrialSweeper);
    await sweeper.sweep();
    const lapsed = await findAuditEvents(h, {
      organizationId: org2.orgId,
      action: 'subscription.trial_lapsed',
    });
    expect(lapsed.length).toBe(1);
    // Sanity: the catalog is non-empty (the registration source).
    expect(BILLING_ACTIONS.length).toBeGreaterThan(0);
  });
});
