/**
 * T019 (US1, SC-001/FR-003): an Owner changes the plan self-serve; entitlements update;
 * the change is audited in-tx; a downgrade the org exceeds is accepted with a
 * downgradeNotice (clamp-forward); unknown plan → 404; retired plan → 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getEntitlements, getSubscription, putPlan } from './billing-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('US1 — subscription plan change (T019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('PUT plan reflects the new plan + entitlements update + audits in-tx', async () => {
    const before = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(before.status).toBe(200);
    expect(before.body['status']).toBe('NONE');

    const res = await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
    expect(res.status).toBe(200);
    expect(res.body['planKey']).toBe('therapy_pro');

    const sub = await getSubscription(h, org.orgId, org.owner.accessToken);
    expect(sub.body['planKey']).toBe('therapy_pro');

    const after = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(after.body['status']).not.toBe('NONE');
    const limits = after.body['limits'] as Record<string, unknown>;
    expect(limits['maxConcurrentActiveMeetings']).toBe(10);
    expect(after.body['features']).toContain('recording');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'subscription.plan_changed',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]?.newValue).toMatchObject({ planKey: 'therapy_pro' });
  });

  it('a downgrade the org exceeds is ACCEPTED with a downgradeNotice (clamp-forward)', async () => {
    const org2 = await createOrgWithOwner(h);
    // Put on therapy_pro (baseSeats 5), bump seats above free's maxSeats (1).
    await putPlan(h, org2.orgId, org2.owner.accessToken, 'therapy_pro');
    // free plan maxSeats = 1, current seats = 5 → exceeds.
    const res = await putPlan(h, org2.orgId, org2.owner.accessToken, 'free');
    expect(res.status).toBe(200);
    expect(res.body['planKey']).toBe('free');
    const notice = res.body['downgradeNotice'] as Record<string, unknown>;
    expect(notice).toBeTruthy();
    expect(notice['policy']).toBe('clamp_forward');
    expect(notice['exceeds']).toContain('maxSeats');
  });

  it('an unknown planKey → 404', async () => {
    const res = await putPlan(h, org.orgId, org.owner.accessToken, 'does_not_exist');
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('NOT_FOUND');
  });

  it('a retired plan → 409 PLAN_NOT_SELECTABLE', async () => {
    const key = `retired_plan_${Date.now()}`;
    await h.prisma.plan.create({
      data: {
        key,
        name: 'billing.plan.retired.name',
        entitlements: { limits: {}, features: [] },
        isActive: false,
        baseSeats: 1,
      },
    });
    const res = await putPlan(h, org.orgId, org.owner.accessToken, key);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('PLAN_NOT_SELECTABLE');
  });
});
