import { Injectable } from '@nestjs/common';
import type {
  PlanLimits,
  PlanLimitsPort,
} from '../../meetings/plan-limits.port.js';
import { EntitlementService } from '../entitlement.service.js';

/**
 * T030 — the real org-backed PlanLimitsPort (002). `getLimits(orgId)` resolves the
 * org's entitlement and returns its `maxDurationMinutes` / `maxConcurrentActiveMeetings`
 * (null = unbounded — the documented safe-permissive default when no plan is configured).
 *
 * The PlanLimitsPort INTERFACE (apps/api/src/meetings/plan-limits.port.ts) is NOT
 * touched; only the binding is repointed. meetings.service.ts is UNCHANGED.
 */
@Injectable()
export class PlanLimitsAdapter implements PlanLimitsPort {
  constructor(private readonly entitlements: EntitlementService) {}

  async getLimits(organizationId: string): Promise<PlanLimits> {
    const { limits } = await this.entitlements.resolve(organizationId);
    return {
      maxDurationMinutes: limits.maxDurationMinutes,
      maxConcurrentActiveMeetings: limits.maxConcurrentActiveMeetings,
    };
  }
}
