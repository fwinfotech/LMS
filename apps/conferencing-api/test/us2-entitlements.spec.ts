/**
 * T029 (US2, SC-003/FR-015): GET entitlements returns the resolved
 * { status, seatAllowance, limits, features }; a premium key is present on an entitling
 * plan + absent (default-deny) otherwise; the NONE case shows unbounded limits + empty
 * features; foreign org → 404.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getEntitlements, putPlan } from './billing-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('US2 — entitlements GET (T029)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('NONE case → unbounded limits + empty features', async () => {
    const res = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('NONE');
    const limits = res.body['limits'] as Record<string, unknown>;
    expect(limits['maxConcurrentActiveMeetings']).toBeNull();
    expect(res.body['features']).toEqual([]);
  });

  it('a premium key is present on an entitling plan, absent on a non-entitling one', async () => {
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
    const pro = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(pro.body['features']).toContain('recording');

    await putPlan(h, org.orgId, org.owner.accessToken, 'free');
    const free = await getEntitlements(h, org.orgId, org.owner.accessToken);
    expect(free.body['features']).not.toContain('recording');
  });

  it('a foreign org → 404', async () => {
    const other = await createOrgWithOwner(h);
    const res = await getEntitlements(h, other.orgId, org.owner.accessToken);
    expect(res.status).toBe(404);
  });
});
