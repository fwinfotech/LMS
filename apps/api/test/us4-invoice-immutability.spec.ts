/**
 * T047 (US4, SC-008/FR-023): a direct UPDATE/DELETE on an ISSUED Invoice row RAISES (the
 * migrations-extra append-only trigger) — immutability at the data layer, not just the app.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  buildSignedWebhook,
  postWebhook,
  seedSubscription,
} from './billing-helpers.js';

describe('US4 — invoice append-only trigger (T047)', () => {
  let h: Harness;
  let org: TestOrg;
  let invoiceId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_imm`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', body, signature);
    const invoice = await h.prisma.invoice.findFirst({
      where: { organizationId: org.orgId },
    });
    invoiceId = invoice!.id;
  });

  afterAll(async () => {
    await h.close();
  });

  it('a direct UPDATE of an ISSUED invoice raises', async () => {
    await expect(
      h.prisma.invoice.update({
        where: { id: invoiceId },
        data: { totalMinor: 0 },
      }),
    ).rejects.toThrow();
  });

  it('a direct DELETE of an ISSUED invoice raises', async () => {
    await expect(
      h.prisma.invoice.delete({ where: { id: invoiceId } }),
    ).rejects.toThrow();
  });
});
