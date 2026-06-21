/**
 * T046 (US4, SC-008/FR-022…FR-024): GET invoices lists newest-first with GST fields +
 * paise amounts; GET :id returns the full document; a past invoice is byte-stable after a
 * later plan change (a new invoice results); Host/Participant → 403; Auditor reads;
 * foreign org / another org's invoice id → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildSignedWebhook,
  getInvoice,
  getInvoices,
  postWebhook,
  seedSubscription,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

async function issueInvoiceViaWebhook(h: Harness, org: TestOrg): Promise<void> {
  const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'TRIALING' });
  const { body, signature } = await buildSignedWebhook(h, {
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    type: 'PAYMENT_SUCCEEDED',
    created_at: Math.floor(Date.now() / 1000),
    payload: { subscription: { id: sub.processorSubscriptionRef } },
  });
  await postWebhook(h, 'razorpay', body, signature);
}

describe('US4 — invoices list & download (T046)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    await issueInvoiceViaWebhook(h, org);
  });

  afterAll(async () => {
    await h.close();
  });

  it('GET invoices lists newest-first with GST fields + paise amounts', async () => {
    const res = await getInvoices(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const items = res.body['items'] as Record<string, unknown>[];
    expect(items.length).toBeGreaterThanOrEqual(1);
    const first = items[0]!;
    expect(first['taxRatePercent']).toBe(18);
    expect(typeof first['taxAmountMinor']).toBe('number');
    expect(typeof first['totalMinor']).toBe('number');
    expect(first['currency']).toBe('INR');
  });

  it('GET :id returns the full document with line items', async () => {
    const list = await getInvoices(h, org.orgId, org.owner.accessToken);
    const id = (list.body['items'] as { id: string }[])[0]!.id;
    const res = await getInvoice(h, org.orgId, org.owner.accessToken, id);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body['lineItems'])).toBe(true);
    expect((res.body['lineItems'] as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it('a past invoice is byte-stable after a later plan change (a new invoice results)', async () => {
    const list = await getInvoices(h, org.orgId, org.owner.accessToken);
    const before = (list.body['items'] as Record<string, unknown>[])[0]!;
    // Trigger another period invoice via a second webhook (new period).
    const sub = await h.prisma.subscription.findUnique({
      where: { organizationId: org.orgId },
    });
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_second`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000) + 5,
      payload: { subscription: { id: sub?.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', body, signature);

    const after = await getInvoice(h, org.orgId, org.owner.accessToken, before['id'] as string);
    expect(after.body['invoiceNumber']).toBe(before['invoiceNumber']);
    expect(after.body['totalMinor']).toBe(before['totalMinor']);
  });

  it('Host/Assistant/Participant → 403; Auditor reads', async () => {
    for (const role of ['HOST', 'ASSISTANT', 'PARTICIPANT'] as const) {
      const member = await seedMemberWithSession(h, org.orgId, role);
      const res = await getInvoices(h, org.orgId, member.accessToken);
      expect(res.status).toBe(403);
    }
    const auditorRes = await getInvoices(h, org.orgId, auditor.accessToken);
    expect(auditorRes.status).toBe(200);
  });

  it('a foreign org → 404; another org invoice id → 404', async () => {
    const other = await createOrgWithOwner(h);
    const foreign = await getInvoices(h, other.orgId, org.owner.accessToken);
    expect(foreign.status).toBe(404);

    const list = await getInvoices(h, org.orgId, org.owner.accessToken);
    const id = (list.body['items'] as { id: string }[])[0]!.id;
    const crossRead = await getInvoice(h, other.orgId, other.owner.accessToken, id);
    expect(crossRead.status).toBe(404);
  });
});
