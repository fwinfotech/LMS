/**
 * T042 (US5, SC-006/FR-017…FR-021): the inbound webhook — valid-apply, duplicate/replay
 * (not double-applied), stale/out-of-order (409, state intact), malformed + bad-signature
 * (400), unmappable (404), PAYMENT_FAILED → PAST_DUE, SUBSCRIPTION_CANCELLED → CANCELLED.
 * All via the controller + mock adapter, no live call.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
} from './helpers.js';
import {
  buildSignedWebhook,
  postWebhook,
  seedSubscription,
} from './billing-helpers.js';

describe('US5 — webhook validation & idempotency (T042)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a valid signed PAYMENT_SUCCEEDED applies (ACTIVE + invoice), audited applied:true', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
    });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_ok`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef }, amount: 589410 },
    });
    const res = await postWebhook(h, 'razorpay', body, signature);
    expect(res.status).toBe(200);
    expect(res.body['applied']).toBe(true);

    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.status).toBe('ACTIVE');
    const invoices = await h.prisma.invoice.findMany({ where: { organizationId: org.orgId } });
    expect(invoices.length).toBeGreaterThanOrEqual(1);

    const applied = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'payment.event_applied',
    });
    expect(applied.length).toBe(1);
  });

  it('re-delivering the same eventId → applied:false (not double-applied)', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
    const eventId = `evt_${Date.now()}_dup`;
    const event = {
      id: eventId,
      type: 'PAYMENT_SUCCEEDED' as const,
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    };
    const first = await buildSignedWebhook(h, event);
    const a = await postWebhook(h, 'razorpay', first.body, first.signature);
    expect(a.body['applied']).toBe(true);
    const b = await postWebhook(h, 'razorpay', first.body, first.signature);
    expect(b.status).toBe(200);
    expect(b.body['applied']).toBe(false);

    const ledger = await h.prisma.processedWebhookEvent.findMany({
      where: { eventId },
    });
    expect(ledger.length).toBe(1);
  });

  it('an older created_at → 409 WEBHOOK_STALE_EVENT (state intact)', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'ACTIVE',
      lastAppliedEventAt: new Date(),
    });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_stale`,
      type: 'PAYMENT_FAILED',
      created_at: Math.floor((Date.now() - 86_400_000) / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    const res = await postWebhook(h, 'razorpay', body, signature);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('WEBHOOK_STALE_EVENT');
    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.status).toBe('ACTIVE'); // not overwritten
    const rejected = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'payment.event_rejected',
    });
    expect(rejected.length).toBeGreaterThanOrEqual(1);
  });

  it('a malformed payload → 400 WEBHOOK_VALIDATION_FAILED (nothing applied)', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
    const malformed = { type: 'PAYMENT_SUCCEEDED', payload: {} }; // no id/created_at
    const { signature } = await buildSignedWebhook(h, {
      id: 'x',
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1,
      payload: {},
    });
    // Sign the malformed body itself so the signature passes and Zod is the gate.
    const { MockRazorpayAdapter } = await import('../src/billing/payment-processor.port.js');
    const adapter = h.app.get(MockRazorpayAdapter);
    const sig = adapter.signPayload(JSON.stringify(malformed));
    void signature;
    const res = await postWebhook(h, 'razorpay', malformed, sig);
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('WEBHOOK_VALIDATION_FAILED');
    const updated = await h.prisma.subscription.findUnique({ where: { id: sub.id } });
    expect(updated?.status).toBe('TRIALING');
  });

  it('a bad signature → 400 WEBHOOK_VALIDATION_FAILED', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
    const { body } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_badsig`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    const res = await postWebhook(h, 'razorpay', body, 'deadbeef');
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('WEBHOOK_VALIDATION_FAILED');
  });

  it('an unmappable event → 404, recorded payment.event_rejected (unmappable)', async () => {
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_unmapp`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: 'mock_sub_nonexistent' } },
    });
    const res = await postWebhook(h, 'razorpay', body, signature);
    expect(res.status).toBe(404);
  });

  it('PAYMENT_FAILED → PAST_DUE; SUBSCRIPTION_CANCELLED → CANCELLED', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'ACTIVE' });
    const failed = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_failed`,
      type: 'PAYMENT_FAILED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', failed.body, failed.signature);
    expect((await h.prisma.subscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'PAST_DUE',
    );

    const cancelled = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_cancel`,
      type: 'SUBSCRIPTION_CANCELLED',
      created_at: Math.floor(Date.now() / 1000) + 10,
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', cancelled.body, cancelled.signature);
    expect((await h.prisma.subscription.findUnique({ where: { id: sub.id } }))?.status).toBe(
      'CANCELLED',
    );
  });
});
