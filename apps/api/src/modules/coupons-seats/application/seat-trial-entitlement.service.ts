import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { SEAT_ASSIGNMENT_REPOSITORY, TRIAL_REPOSITORY } from '../coupons-seats.tokens';
import type { SeatAssignmentRepository, TrialRepository } from '../domain/ports';

/**
 * Seat/trial entitlement resolver (041, FR-014). Registered as a SECOND resolver into the 008
 * `EntitlementRegistry` (allow-if-any chain), so paid content is gated consistently however access was
 * obtained — and a seat assignment or live trial grants it. Fail-closed: returns true ONLY for an active
 * `SeatAssignment` OR a live `Trial` (`status='active' AND expiresAt > now`, evaluated against the injected
 * clock). A revoked seat, a lapsed/expired trial, or a cross-tenant row all return false. No HTTP/SQL here.
 */
@Injectable()
export class SeatTrialEntitlementService {
  constructor(
    @Inject(SEAT_ASSIGNMENT_REPOSITORY) private readonly assignments: SeatAssignmentRepository,
    @Inject(TRIAL_REPOSITORY) private readonly trials: TrialRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async isEntitled(tenantId: string, accountId: string, courseId: string): Promise<boolean> {
    const now = this.clock.now();
    if (await this.assignments.hasActiveForCourse(tenantId, accountId, courseId)) return true;
    if (await this.trials.hasLiveTrial(tenantId, accountId, courseId, now)) return true;
    return false;
  }
}
