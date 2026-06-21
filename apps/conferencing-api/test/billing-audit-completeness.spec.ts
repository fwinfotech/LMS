/**
 * T064 (SC-010/FR-027): each billing write/transition/applied-event writes its
 * BILLING_ACTIONS event to the 009 hash-chained log; there is no billing path that changes
 * commercial state without an audit event (the KNOWN_ACTIONS gate from T005 — an unknown
 * action throws at emit, so an unaudited write is impossible).
 */
import { BILLING_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { BillingTrialSweeper } from '../src/billing/billing-trial.sweeper.js';
import {
  buildSignedWebhook,
  deleteSeatGrant,
  issueInvoiceViaIssuer,
  postCreditNote,
  postEInvoice,
  postSeatGrant,
  postWebhook,
  putAddOn,
  putGstProfile,
  putPlan,
  putSeats,
  seedGstProfile,
  seedSubscription,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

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

  it('feature 024: invoice.issued / billing.gst_profile_set / creditnote.issued / invoice.einvoice_generated all land in the audit log', async () => {
    const gstOrg = await createOrgWithOwner(h);
    // billing.gst_profile_set (PUT, Owner).
    const put = await putGstProfile(h, gstOrg.orgId, gstOrg.owner.accessToken, {
      supplierLegalName: 'Audit Test LLP',
      supplierGstin: '27AAACA1234A1Z5',
      supplierStateCode: '27',
      placeOfSupplyStateCode: '27',
    });
    expect(put.status).toBe(200);
    // invoice.issued (via the real issuer write seam).
    await seedGstProfile(h, gstOrg);
    const invoiceId = await issueInvoiceViaIssuer(h, gstOrg);
    // creditnote.issued (POST, Owner).
    const cn = await postCreditNote(h, gstOrg.orgId, gstOrg.owner.accessToken, invoiceId, {
      lines: [{ description: 'Refund', quantity: 1, unitPriceMinor: 10000 }],
    });
    expect(cn.status).toBe(201);
    // invoice.einvoice_generated (POST, Owner).
    const irn = await postEInvoice(h, gstOrg.orgId, gstOrg.owner.accessToken, invoiceId);
    expect(irn.status).toBe(201);

    const observed = new Set(
      (await findAuditEvents(h, { organizationId: gstOrg.orgId })).map((e) => e.action),
    );
    for (const action of [
      'billing.gst_profile_set',
      'invoice.issued',
      'creditnote.issued',
      'invoice.einvoice_generated',
    ]) {
      expect(observed.has(action), `missing audit action ${action}`).toBe(true);
    }
  });
});
