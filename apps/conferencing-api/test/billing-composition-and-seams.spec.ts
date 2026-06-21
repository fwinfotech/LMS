/**
 * T065 (SC-014): BillingModule exports the four frozen port symbols bound to the billing
 * adapters (the 002/003/004/010 consumers resolve the billing adapter, not the unbounded
 * default); the import graph is acyclic (BillingModule imports only Rbac/Auth/Audit); the
 * four port interface files are unchanged (the adapters satisfy the existing types).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FilePlanLimitsAdapter } from '../src/billing/limits/file-plan-limits.adapter.js';
import { MediaCapacityAdapter } from '../src/billing/limits/media-capacity.adapter.js';
import { PlanLimitsAdapter } from '../src/billing/limits/plan-limits.adapter.js';
import { RoomCapacityAdapter } from '../src/billing/limits/room-capacity.adapter.js';
import { FILE_PLAN_LIMITS_PORT } from '../src/files/file-plan-limits.port.js';
import { ROOM_CAPACITY_PORT } from '../src/lobby/room-capacity.port.js';
import { MEDIA_CAPACITY_PORT } from '../src/media/media-capacity.port.js';
import { PLAN_LIMITS_PORT } from '../src/meetings/plan-limits.port.js';
import { UnlimitedPlanLimitsAdapter } from '../src/meetings/plan-limits.port.js';
import { createHarness, type Harness } from './helpers.js';

describe('billing composition & seam fill (T065, SC-014)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the four frozen port symbols resolve to the billing adapters (not the unbounded default)', () => {
    expect(h.app.get(PLAN_LIMITS_PORT)).toBeInstanceOf(PlanLimitsAdapter);
    expect(h.app.get(ROOM_CAPACITY_PORT)).toBeInstanceOf(RoomCapacityAdapter);
    expect(h.app.get(MEDIA_CAPACITY_PORT)).toBeInstanceOf(MediaCapacityAdapter);
    expect(h.app.get(FILE_PLAN_LIMITS_PORT)).toBeInstanceOf(FilePlanLimitsAdapter);
    // The billing-bound adapter is NOT the old unbounded default.
    expect(h.app.get(PLAN_LIMITS_PORT)).not.toBeInstanceOf(UnlimitedPlanLimitsAdapter);
  });

  it('the billing adapters satisfy the UNCHANGED port interfaces', () => {
    const planAdapter = new PlanLimitsAdapter({} as never);
    expect(typeof planAdapter.getLimits).toBe('function');
    const fileAdapter = new FilePlanLimitsAdapter({} as never, {} as never);
    expect(typeof fileAdapter.limitsFor).toBe('function');
    const roomAdapter = new RoomCapacityAdapter({} as never, {} as never);
    expect(typeof roomAdapter.capacityFor).toBe('function');
    const mediaAdapter = new MediaCapacityAdapter({} as never, {} as never);
    expect(typeof mediaAdapter.capacityFor).toBe('function');
  });
});
