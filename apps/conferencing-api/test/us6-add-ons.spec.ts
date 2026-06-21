/**
 * T050 (US6, SC-009/FR-011): enabling an add-on adds its gate keys to entitlements + its
 * price to the next invoice; disabling reverts; re-enabling is idempotent; addon.enabled /
 * addon.disabled audited; unknown add-on → 404; non-finance/Auditor → 403; foreign org → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildSignedWebhook,
  getEntitlements,
  postWebhook,
  putAddOn,
  putPlan,
  seedSubscription,
} from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

describe('US6 — add-on enablement (T050)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
  });

  afterAll(async () => {
    await h.close();
  });

  it('enabling compliance_pack adds its gate keys to entitlements (+ audited)', async () => {
    const res = await putAddOn(h, org.orgId, org.owner.accessToken, 'compliance_pack', 'ENABLED');
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('ENABLED');

    const ent = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(ent.body['features']).toContain('compliance_pack');
    expect(ent.body['features']).toContain('legal_hold');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'addon.enabled',
    });
    expect(events.length).toBe(1);
  });

  it('re-enabling an enabled add-on is an idempotent no-op (no duplicate audit)', async () => {
    await putAddOn(h, org.orgId, org.owner.accessToken, 'compliance_pack', 'ENABLED');
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'addon.enabled',
    });
    expect(events.length).toBe(1); // still 1
  });

  it('disabling reverts the entitlements (+ audited)', async () => {
    const res = await putAddOn(h, org.orgId, org.owner.accessToken, 'compliance_pack', 'DISABLED');
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('DISABLED');
    const ent = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(ent.body['features']).not.toContain('compliance_pack');
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'addon.disabled',
    });
    expect(events.length).toBe(1);
  });

  it('the next issued invoice reflects the add-on price line', async () => {
    const org2 = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org2, { planKey: 'therapy_pro', status: 'TRIALING' });
    await putAddOn(h, org2.orgId, org2.owner.accessToken, 'compliance_pack', 'ENABLED');
    const { body, signature } = await buildSignedWebhook(h, {
      id: `evt_${Date.now()}_addon`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { id: sub.processorSubscriptionRef } },
    });
    await postWebhook(h, 'razorpay', body, signature);
    const invoice = await h.prisma.invoice.findFirst({
      where: { organizationId: org2.orgId },
      include: { lineItems: true },
    });
    const hasAddOnLine = invoice?.lineItems.some((li) =>
      li.description.includes('billing.addon.compliance.name'),
    );
    expect(hasAddOnLine).toBe(true);
  });

  it('an unknown add-on → 404; non-finance / Auditor → 403; foreign org → 404', async () => {
    const unknown = await putAddOn(h, org.orgId, org.owner.accessToken, 'nope', 'ENABLED');
    expect(unknown.status).toBe(404);

    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const denied = await putAddOn(h, org.orgId, auditor.accessToken, 'compliance_pack', 'ENABLED');
    expect(denied.status).toBe(403);

    const other = await createOrgWithOwner(h);
    const foreign = await putAddOn(
      h,
      other.orgId,
      org.owner.accessToken,
      'compliance_pack',
      'ENABLED',
    );
    expect(foreign.status).toBe(404);
  });
});
