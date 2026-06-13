/**
 * T043 (US5, SC-007/FR-018): after applying a webhook carrying a payment-method token, no
 * stored row (ProcessedWebhookEvent / PaymentMethodRef / audit event) contains a card
 * number — tokens/refs only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, createOrgWithOwner, type Harness } from './helpers.js';
import {
  buildSignedWebhook,
  postWebhook,
  seedSubscription,
} from './billing-helpers.js';

const CARD_NUMBER = '4111111111111111';

describe('US5 — no card data stored (T043)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a token-carrying webhook stores tokens/refs only — never a card number', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_card`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        subscription: { id: sub.processorSubscriptionRef },
        paymentMethodToken: 'tok_visa_safe',
        brandHint: 'visa',
        last4Hint: '1111',
      },
    });
    const res = await postWebhook(h, 'razorpay', body, signature);
    expect(res.status).toBe(200);

    const paymentMethods = await h.prisma.paymentMethodRef.findMany({
      where: { organizationId: org.orgId },
    });
    expect(paymentMethods.length).toBeGreaterThanOrEqual(1);
    for (const pm of paymentMethods) {
      expect(pm.token).not.toContain(CARD_NUMBER);
      expect(pm.token).toBe('tok_visa_safe');
      expect(pm.last4Hint).toBe('1111'); // a display hint, not the full PAN
    }

    // No stored row anywhere contains the full card number.
    const events = await h.prisma.processedWebhookEvent.findMany({
      where: { organizationId: org.orgId },
    });
    for (const e of events) {
      expect(JSON.stringify(e)).not.toContain(CARD_NUMBER);
    }
    const audit = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
    });
    for (const a of audit) {
      expect(JSON.stringify(a)).not.toContain(CARD_NUMBER);
    }
  });
});
