import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import {
  MEMBER_LOOKUP,
  SEAT_ASSIGNMENT_REPOSITORY,
  SEAT_BILLING_PORT,
  SEAT_POOL_REPOSITORY,
} from '../coupons-seats.tokens';
import { availableSeats } from '../domain/coupon-eligibility';
import {
  CouponsSeatsForbiddenError,
  CouponsSeatsNotFoundError,
  CouponsSeatsValidationError,
  LearnerNotMemberError,
  SeatAssignmentNotFoundError,
  SeatPoolExhaustedError,
} from '../domain/errors';
import type {
  MemberLookup,
  SeatAssignmentRepository,
  SeatBillingPort,
  SeatPoolRepository,
} from '../domain/ports';
import type { SeatAssignmentView, SeatPoolView } from '../domain/views';

const toPoolView = (p: {
  id: string;
  courseId: string;
  totalSeats: number;
  assignedSeats: number;
}): SeatPoolView => ({
  id: p.id,
  courseId: p.courseId,
  totalSeats: p.totalSeats,
  assignedSeats: p.assignedSeats,
  availableSeats: availableSeats(p),
});

/**
 * B2B seat-pool use cases (041, FR-006..010). An admin buys a pool (one settled invoice via 029), assigns a
 * seat to an org MEMBER (FR-018) — which creates the assignment row, grants paid access via the entitlement
 * chain, and enrolls (FR-007) — and revokes (flips to revoked, withdraws access, RETAINS progress, frees the
 * seat — FR-010). Pool capacity is never oversubscribed: assign/revoke run under a pool FOR UPDATE row lock,
 * backed by a partial-unique index on active assignments. No HTTP/SQL here.
 */
@Injectable()
export class SeatsService {
  constructor(
    @Inject(SEAT_POOL_REPOSITORY) private readonly pools: SeatPoolRepository,
    @Inject(SEAT_ASSIGNMENT_REPOSITORY) private readonly assignments: SeatAssignmentRepository,
    @Inject(MEMBER_LOOKUP) private readonly members: MemberLookup,
    @Inject(SEAT_BILLING_PORT) private readonly billing: SeatBillingPort,
    private readonly enrollments: EnrollmentsService,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async buyPool(
    actor: Principal,
    input: { courseId: string; totalSeats: number; currency?: string; idempotencyKey: string },
  ): Promise<SeatPoolView> {
    this.assertAdmin(actor);
    if (!Number.isInteger(input.totalSeats) || input.totalSeats <= 0) {
      throw new CouponsSeatsValidationError('totalSeats must be a positive integer', 'totalSeats');
    }
    const priceCents = await this.billing.productPriceCents(actor.tenantId, input.courseId);
    if (priceCents === null) throw new CouponsSeatsNotFoundError('No paid product for this course');

    const currency = input.currency ?? 'INR';
    const { invoiceId } = await this.billing.settlePoolPurchase({
      tenantId: actor.tenantId,
      buyerId: actor.accountId,
      courseId: input.courseId,
      totalSeats: input.totalSeats,
      priceCents,
      currency,
      idempotencyKey: input.idempotencyKey,
    });

    const pool = await this.pools.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId: input.courseId,
      totalSeats: input.totalSeats,
      currency,
      purchasedInvoiceId: invoiceId,
    });
    await this.audit.record({
      action: 'seatpool.purchased',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'seat_pool',
      resourceId: pool.id,
      metadata: { courseId: input.courseId, totalSeats: input.totalSeats },
      occurredAt: this.clock.now(),
    });
    return toPoolView(pool);
  }

  async getPool(actor: Principal, poolId: string): Promise<SeatPoolView> {
    this.assertAdmin(actor);
    const pool = await this.pools.findById(actor.tenantId, poolId);
    if (!pool) throw new CouponsSeatsNotFoundError('Pool not found');
    return toPoolView(pool);
  }

  async listPools(
    actor: Principal,
    filter: { courseId?: string; page: number; pageSize: number },
  ): Promise<{ items: SeatPoolView[]; page: number; pageSize: number; total: number }> {
    this.assertAdmin(actor);
    const { items, total } = await this.pools.list(actor.tenantId, filter);
    return { items: items.map(toPoolView), page: filter.page, pageSize: filter.pageSize, total };
  }

  /**
   * Assign a seat (FR-007/008/018). Idempotent on (tenant, pool, learner): a repeat returns the existing
   * assignment and consumes no extra seat. The assignment row is written under the pool lock BEFORE the
   * enroll, so the entitlement chain already sees the seat when `enroll` runs its access check.
   */
  async assignSeat(
    actor: Principal,
    poolId: string,
    learnerId: string,
  ): Promise<SeatAssignmentView> {
    this.assertAdmin(actor);
    const pool = await this.pools.findById(actor.tenantId, poolId);
    if (!pool) throw new CouponsSeatsNotFoundError('Pool not found');

    // FR-018: the target MUST already be an active member; assignment never invites/creates a member.
    if (!(await this.members.isActiveMember(actor.tenantId, learnerId))) {
      throw new LearnerNotMemberError();
    }

    const existing = await this.assignments.findActive(actor.tenantId, poolId, learnerId);
    if (existing) {
      // Idempotent: ensure access is granted (enroll is itself idempotent) and return the existing row.
      await this.enrollSeat(actor, pool.courseId, learnerId, existing.enrollmentId, existing.id);
      const fresh = await this.pools.findById(actor.tenantId, poolId);
      return this.assignmentView(
        existing.id,
        poolId,
        learnerId,
        pool.courseId,
        'assigned',
        fresh ?? pool,
      );
    }

    const { assignment, created, exhausted } = await this.assignments.assignUnderLock({
      assignmentId: this.ids.uuid(),
      tenantId: actor.tenantId,
      poolId,
      courseId: pool.courseId,
      learnerId,
      now: this.clock.now(),
    });
    if (exhausted) throw new SeatPoolExhaustedError();

    // Grant access (entitlement chain sees the active seat) and enroll. enroll is idempotent.
    const enrollmentId = await this.enrollSeat(
      actor,
      pool.courseId,
      learnerId,
      null,
      assignment.id,
    );
    if (created && enrollmentId) {
      await this.assignments.setEnrollmentId(actor.tenantId, assignment.id, enrollmentId);
    }
    await this.audit.record({
      action: 'seat.assigned',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'seat_assignment',
      resourceId: assignment.id,
      metadata: { poolId, courseId: pool.courseId, learnerId },
      occurredAt: this.clock.now(),
    });
    const fresh = await this.pools.findById(actor.tenantId, poolId);
    return this.assignmentView(
      assignment.id,
      poolId,
      learnerId,
      pool.courseId,
      'assigned',
      fresh ?? pool,
    );
  }

  /**
   * Revoke a seat (FR-010). Flips the active assignment to revoked (never deletes), withdraws the
   * enrollment access (RETAINS progress — withdraw never touches LessonCompletion), decrements the pool
   * counter, and frees the seat for immediate reassignment (no cooldown).
   */
  async revokeSeat(
    actor: Principal,
    poolId: string,
    learnerId: string,
  ): Promise<SeatAssignmentView> {
    this.assertAdmin(actor);
    const pool = await this.pools.findById(actor.tenantId, poolId);
    if (!pool) throw new CouponsSeatsNotFoundError('Pool not found');

    const revoked = await this.assignments.revokeUnderLock({
      tenantId: actor.tenantId,
      poolId,
      learnerId,
      now: this.clock.now(),
    });
    if (!revoked) throw new SeatAssignmentNotFoundError();

    // Withdraw the seat-derived enrollment access. Progress (LessonCompletion) is untouched by withdraw.
    try {
      await this.enrollments.withdraw(actor, pool.courseId, learnerId);
    } catch {
      // No active enrollment to withdraw (already gone) — the access removal is still complete.
    }
    await this.audit.record({
      action: 'seat.revoked',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'seat_assignment',
      resourceId: revoked.id,
      metadata: { poolId, courseId: pool.courseId, learnerId },
      occurredAt: this.clock.now(),
    });
    const fresh = await this.pools.findById(actor.tenantId, poolId);
    return this.assignmentView(
      revoked.id,
      poolId,
      learnerId,
      pool.courseId,
      'revoked',
      fresh ?? pool,
    );
  }

  /** Enroll the learner for the seat (idempotent). Returns the enrollment id. */
  private async enrollSeat(
    actor: Principal,
    courseId: string,
    learnerId: string,
    existingEnrollmentId: string | null,
    _assignmentId: string,
  ): Promise<string | null> {
    const view = await this.enrollments.enroll(actor, courseId, learnerId);
    return existingEnrollmentId ?? view.id;
  }

  private assignmentView(
    assignmentId: string,
    poolId: string,
    learnerId: string,
    courseId: string,
    status: 'assigned' | 'revoked',
    pool: { totalSeats: number; assignedSeats: number },
  ): SeatAssignmentView {
    return {
      assignmentId,
      poolId,
      learnerId,
      courseId,
      status,
      availableSeats: availableSeats(pool),
    };
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new CouponsSeatsForbiddenError();
    }
  }
}
