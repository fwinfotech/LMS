/**
 * T063 (SC-012/FR-029): across every billing surface a viewer from org B on org A's :orgId
 * → 404 (cross-org never visible or actionable); the webhook maps to its org only via the
 * stored processorSubscriptionRef — an event mapped to org A never touches org B.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildSignedWebhook,
  getAddOns,
  getEntitlements,
  getInvoices,
  getSeats,
  getSubscription,
  postWebhook,
  putPlan,
  seedSubscription,
} from './billing-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('billing tenant isolation (T063, SC-012)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    await putPlan(h, orgA.orgId, orgA.owner.accessToken, 'therapy_pro');
  });

  afterAll(async () => {
    await h.close();
  });

  it('org B owner on org A surfaces → 404 on every read', async () => {
    const reads = [
      () => getSubscription(h, orgA.orgId, orgB.owner.accessToken),
      () => getSeats(h, orgA.orgId, orgB.owner.accessToken),
      () => getAddOns(h, orgA.orgId, orgB.owner.accessToken),
      () => getInvoices(h, orgA.orgId, orgB.owner.accessToken),
      () => getEntitlements(h, orgA.orgId, orgB.owner.accessToken),
    ];
    for (const read of reads) {
      const res = await read();
      expect(res.status).toBe(404);
    }
  });

  it('a webhook maps to its org only via processorSubscriptionRef — never touches org B', async () => {
    // Fresh orgs: one subscription per org (orgA/orgB already carry subscriptions).
    const wOrgA = await createOrgWithOwner(h);
    const wOrgB = await createOrgWithOwner(h);
    const subA = await seedSubscription(h, wOrgA, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
    });
    const subB = await seedSubscription(h, wOrgB, {
      planKey: 'therapy_pro',
      status: 'TRIALING',
    });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_iso`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: subA.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', body, signature);

    const updatedA = await h.prisma.subscription.findUnique({ where: { id: subA.id } });
    const updatedB = await h.prisma.subscription.findUnique({ where: { id: subB.id } });
    expect(updatedA?.status).toBe('ACTIVE'); // applied to org A
    expect(updatedB?.status).toBe('TRIALING'); // org B untouched
  });
});
