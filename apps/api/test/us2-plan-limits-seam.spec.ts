/**
 * T027 (US2, SC-002/FR-012/FR-014): the 002 PlanLimitsPort + 010 FilePlanLimitsPort seam
 * fill. With the org on a plan, each frozen port returns the org's plan value through its
 * UNCHANGED interface; with no plan configured each returns the documented safe default;
 * plus an interface-unchanged assertion.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, createOrgWithOwner, type Harness } from './helpers.js';
import { putPlan } from './billing-helpers.js';
import {
  PLAN_LIMITS_PORT,
  type PlanLimitsPort,
} from '../src/meetings/plan-limits.port.js';
import {
  FILE_PLAN_LIMITS_PORT,
  type FilePlanLimitsPort,
} from '../src/files/file-plan-limits.port.js';

describe('US2 — plan-limits seam (002 + 010) (T027)', () => {
  let h: Harness;
  let planLimits: PlanLimitsPort;
  let fileLimits: FilePlanLimitsPort;

  beforeAll(async () => {
    h = await createHarness();
    planLimits = h.app.get<PlanLimitsPort>(PLAN_LIMITS_PORT);
    fileLimits = h.app.get<FilePlanLimitsPort>(FILE_PLAN_LIMITS_PORT);
  });

  afterAll(async () => {
    await h.close();
  });

  it('002 PlanLimitsPort.getLimits returns the org plan value through the unchanged seam', async () => {
    const org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro');
    const limits = await planLimits.getLimits(org.orgId);
    // therapy_pro: maxConcurrentActiveMeetings 10, maxDurationMinutes null (unbounded).
    expect(limits.maxConcurrentActiveMeetings).toBe(10);
    expect(limits.maxDurationMinutes).toBeNull();
  });

  it('010 FilePlanLimitsPort.limitsFor returns the min(orgConfigured, plan) ceiling', async () => {
    const org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'free'); // fileMaxSizeBytes 10 MiB
    const limits = await fileLimits.limitsFor(org.orgId);
    // free plan ceiling (10 MiB) is below the env default (25 MiB) → min wins.
    expect(limits.maxSizeBytes).toBe(10485760);
    expect(Array.isArray(limits.allowedMimeTypes)).toBe(true);
  });

  it('with NO plan configured each returns the safe-permissive default', async () => {
    const org = await createOrgWithOwner(h);
    const planLimitsNoPlan = await planLimits.getLimits(org.orgId);
    expect(planLimitsNoPlan.maxConcurrentActiveMeetings).toBeNull();
    expect(planLimitsNoPlan.maxDurationMinutes).toBeNull();
    const fileLimitsNoPlan = await fileLimits.limitsFor(org.orgId);
    // no tighter plan limit → the org-configured env default (25 MiB).
    expect(fileLimitsNoPlan.maxSizeBytes).toBe(26214400);
  });

  it('the billing adapters satisfy the UNCHANGED port interfaces', () => {
    expect(typeof planLimits.getLimits).toBe('function');
    expect(planLimits.getLimits.length).toBe(1);
    expect(typeof fileLimits.limitsFor).toBe('function');
    expect(fileLimits.limitsFor.length).toBe(1);
  });
});
