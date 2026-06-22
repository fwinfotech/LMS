import { Injectable } from '@nestjs/common';

/**
 * T017 — plan-tier limits seam (R4/C4 — feature 015 owns the values). The
 * default adapter returns `null` for every cap, meaning unbounded ⇒ creation
 * always proceeds. Feature 015 replaces the binding with real tier limits
 * WITHOUT changing this interface.
 */
export interface PlanLimits {
  /** Max meeting duration in minutes, or null = no cap. */
  maxDurationMinutes: number | null;
  /** Max simultaneously active (SCHEDULED/STARTED) meetings, or null = no cap. */
  maxConcurrentActiveMeetings: number | null;
}

export interface PlanLimitsPort {
  getLimits(organizationId: string): Promise<PlanLimits>;
}

export const PLAN_LIMITS_PORT = Symbol('PLAN_LIMITS_PORT');

/** Default binding: everything unbounded (feature 015 not yet built). */
@Injectable()
export class UnlimitedPlanLimitsAdapter implements PlanLimitsPort {
  async getLimits(): Promise<PlanLimits> {
    return { maxDurationMinutes: null, maxConcurrentActiveMeetings: null };
  }
}
