/**
 * T051 (US6, SC-009/FR-001): GET /billing/plans returns the active plans + add-ons with
 * i18n-key names, entitlements, pricing (paise), and vertical labels; retired entries are
 * omitted; the response carries everything a quote needs; no token → 401.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getPlans } from './billing-helpers.js';
import { api, createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('US6 — plan/add-on catalog (T051)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('returns active plans + add-ons with entitlements + pricing (quote inputs)', async () => {
    const res = await getPlans(h, org.owner.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['currency']).toBe('INR');
    const plans = res.body['plans'] as Record<string, unknown>[];
    const therapy = plans.find((p) => p['key'] === 'therapy_pro');
    expect(therapy).toBeTruthy();
    expect(therapy!['vertical']).toBe('therapy');
    expect(therapy!['name']).toBe('billing.plan.therapyPro.name');
    expect(typeof therapy!['perSeatPriceMinor']).toBe('number');
    expect(therapy!['entitlements']).toBeTruthy();

    const addOns = res.body['addOns'] as Record<string, unknown>[];
    expect(addOns.some((a) => a['key'] === 'compliance_pack')).toBe(true);
  });

  it('omits retired plans', async () => {
    await h.prisma.plan.create({
      data: {
        key: `retired_${Date.now()}`,
        name: 'billing.plan.retired.name',
        entitlements: { limits: {}, features: [] },
        isActive: false,
        baseSeats: 1,
      },
    });
    const res = await getPlans(h, org.owner.accessToken);
    const keys = (res.body['plans'] as { key: string }[]).map((p) => p.key);
    expect(keys.some((k) => k.startsWith('retired_'))).toBe(false);
  });

  it('no token → 401', async () => {
    const res = await api(h, 'GET', '/billing/plans');
    expect(res.status).toBe(401);
  });
});
