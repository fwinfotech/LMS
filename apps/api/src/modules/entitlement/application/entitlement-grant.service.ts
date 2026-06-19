import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { anyLiveSource, type RevokeReason } from '../domain/entitlement.rules';
import { EntitlementForbiddenError, SeatGrantNotFoundError } from '../domain/resolver-errors';
import type {
  EnrollmentAccessPort,
  EntitlementRepository,
  RefundReport,
  SeatGrantRepository,
  SubscriptionLifecyclePort,
} from '../domain/resolver-ports';
import {
  ENROLLMENT_ACCESS_PORT,
  ENTITLEMENT_REPOSITORY,
  SEAT_GRANT_REPOSITORY,
  SUBSCRIPTION_LIFECYCLE_PORT,
} from '../entitlement.tokens';

export interface SeatAssignResult {
  seatGrantId: string;
  courseId: string;
  learnerId: string;
  entitlementId: string;
  state: string;
}

/**
 * Owns the entitlement grant/revoke lifecycle (039). Called by 029 (pay/activate), the refund report, the
 * expiry sweep, and the seat-admin routes. Each grant/revoke is idempotent and rides the repository's
 * exactly-once transition (FR-004/005/009). On a last-source revocation it drives 015 to suspend access
 * (FR-013); on a re-grant it restores it. No HTTP/SQL here — all I/O behind ports; clock injected.
 */
@Injectable()
export class EntitlementGrantService {
  constructor(
    @Inject(ENTITLEMENT_REPOSITORY) private readonly entitlements: EntitlementRepository,
    @Inject(SEAT_GRANT_REPOSITORY) private readonly seats: SeatGrantRepository,
    @Inject(SUBSCRIPTION_LIFECYCLE_PORT)
    private readonly subscriptions: SubscriptionLifecyclePort,
    @Inject(ENROLLMENT_ACCESS_PORT) private readonly access: EnrollmentAccessPort,
    private readonly policy: PolicyService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ── Grants ──────────────────────────────────────────────────────────────────────────────────────--─

  /** Grant a course purchase's entitlement on first settle of a course invoice (029 → this, FR-004). */
  async grantFromPurchase(
    tenantId: string,
    accountId: string,
    courseId: string,
    invoiceId: string,
  ): Promise<void> {
    const now = this.clock.now();
    const res = await this.entitlements.grant({
      tenantId,
      accountId,
      courseId,
      sourceKind: 'purchase',
      sourceRef: invoiceId,
      now,
    });
    if (!res.created) return; // idempotent re-fire — no second event, no audit, no restore churn
    await this.access.restore(tenantId, accountId, courseId);
    await this.audit.record({
      action: 'entitlement.granted',
      tenantId,
      resource: 'entitlement',
      resourceId: res.entitlementId,
      metadata: { accountId, courseId, sourceKind: 'purchase' },
      occurredAt: now,
    });
  }

  /**
   * Grant a subscription's entitlements on activation (029 → this). Fans out to every course the plan
   * covers; a plan covering all courses cannot fan out by id, so only its explicit course ids are
   * granted eagerly here (broad coverage still resolves allow via the subscription source at read time
   * for courses with a live subscription row). Idempotent per (account, course, subscription).
   */
  async grantFromSubscription(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
  ): Promise<void> {
    const coverage = await this.subscriptions.coverageFor(tenantId, subscriptionId);
    if (!coverage) return;
    const now = this.clock.now();
    for (const courseId of coverage.courseIds) {
      const res = await this.entitlements.grant({
        tenantId,
        accountId,
        courseId,
        sourceKind: 'subscription',
        sourceRef: subscriptionId,
        now,
      });
      if (!res.created) continue;
      await this.access.restore(tenantId, accountId, courseId);
      await this.audit.record({
        action: 'entitlement.granted',
        tenantId,
        resource: 'entitlement',
        resourceId: res.entitlementId,
        metadata: { accountId, courseId, sourceKind: 'subscription' },
        occurredAt: now,
      });
    }
  }

  // ── Seat admin (P4) ─────────────────────────────────────────────────────────────────────────────--─

  async assignSeat(
    actor: Principal,
    courseId: string,
    learnerId: string,
  ): Promise<SeatAssignResult> {
    this.assertAdmin(actor);
    const now = this.clock.now();
    const { seatGrant, created } = await this.seats.assign({
      tenantId: actor.tenantId,
      accountId: learnerId,
      courseId,
      assignedBy: actor.accountId,
      now,
    });
    const grantRes = await this.entitlements.grant({
      tenantId: actor.tenantId,
      accountId: learnerId,
      courseId,
      sourceKind: 'seat',
      sourceRef: seatGrant.id,
      now,
    });
    if (created || grantRes.created) {
      await this.access.restore(actor.tenantId, learnerId, courseId);
      await this.audit.record({
        action: 'entitlement.seat.assigned',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'seat_grant',
        resourceId: seatGrant.id,
        metadata: { accountId: learnerId, courseId },
        occurredAt: now,
      });
    }
    return {
      seatGrantId: seatGrant.id,
      courseId,
      learnerId,
      entitlementId: grantRes.entitlementId,
      state: seatGrant.state,
    };
  }

  async revokeSeat(actor: Principal, seatGrantId: string): Promise<void> {
    this.assertAdmin(actor);
    const seat = await this.seats.findById(actor.tenantId, seatGrantId);
    if (!seat) throw new SeatGrantNotFoundError();
    const now = this.clock.now();
    const released = await this.seats.release(actor.tenantId, seatGrantId, now);
    const flipped = await this.entitlements.revoke(
      actor.tenantId,
      seat.accountId,
      seat.courseId,
      'seat',
      seat.id,
      'seat_revoked',
      now,
    );
    if (released || flipped) {
      await this.suspendIfNoLiveSource(actor.tenantId, seat.accountId, seat.courseId, now);
      await this.audit.record({
        action: 'entitlement.seat.revoked',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'seat_grant',
        resourceId: seat.id,
        metadata: { accountId: seat.accountId, courseId: seat.courseId },
        occurredAt: now,
      });
    }
  }

  // ── Revocations ─────────────────────────────────────────────────────────────────────────────────--─

  /**
   * Revoke entitlements for a settled refund (029 → this, FR-015). A partial refund revokes only the
   * refunded resources' purchase entitlement; a full refund revokes every course on the purchase. Other
   * live sources (e.g. a separate subscription) keep access open.
   */
  async revokeForRefundedResources(tenantId: string, refund: RefundReport): Promise<void> {
    const now = this.clock.now();
    for (const courseId of refund.refundedCourseIds) {
      const flipped = await this.entitlements.revoke(
        tenantId,
        refund.accountId,
        courseId,
        'purchase',
        refund.purchaseRef,
        'refund',
        now,
      );
      if (!flipped) continue;
      await this.suspendIfNoLiveSource(tenantId, refund.accountId, courseId, now);
      await this.audit.record({
        action: 'entitlement.revoked',
        tenantId,
        resource: 'entitlement',
        metadata: {
          accountId: refund.accountId,
          courseId,
          sourceKind: 'purchase',
          reason: 'refund',
        },
        occurredAt: now,
      });
    }
  }

  /** Revoke all of a subscription's entitlements on cancellation (029 → this). */
  async revokeSubscription(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
    reason: RevokeReason = 'subscription_canceled',
  ): Promise<void> {
    const now = this.clock.now();
    const courseIds = await this.entitlements.revokeBySourceRef(
      tenantId,
      'subscription',
      subscriptionId,
      reason,
      now,
    );
    for (const courseId of courseIds) {
      await this.suspendIfNoLiveSource(tenantId, accountId, courseId, now);
      await this.audit.record({
        action: 'entitlement.revoked',
        tenantId,
        resource: 'entitlement',
        metadata: { accountId, courseId, sourceKind: 'subscription', reason },
        occurredAt: now,
      });
    }
  }

  /**
   * The periodic sweep (FR-014): revoke every live subscription entitlement past
   * `currentPeriodEnd + graceWindow`. Idempotent — a swept row is already `revoked` next time. Uses the
   * injected clock via the caller-supplied `now`, never wall-clock.
   */
  async revokeExpiredSubscriptions(now: Date, graceHours: number): Promise<number> {
    const expired = await this.entitlements.findExpiredSubscriptions(now, graceHours);
    let revoked = 0;
    for (const e of expired) {
      const flipped = await this.entitlements.revoke(
        e.tenantId,
        e.accountId,
        e.courseId,
        'subscription',
        e.sourceRef,
        'subscription_expired',
        now,
      );
      if (!flipped) continue;
      revoked += 1;
      await this.suspendIfNoLiveSource(e.tenantId, e.accountId, e.courseId, now);
      await this.audit.record({
        action: 'entitlement.revoked',
        tenantId: e.tenantId,
        resource: 'entitlement',
        resourceId: e.id,
        metadata: {
          accountId: e.accountId,
          courseId: e.courseId,
          sourceKind: 'subscription',
          reason: 'subscription_expired',
        },
        occurredAt: now,
      });
    }
    return revoked;
  }

  // ── Internals ───────────────────────────────────────────────────────────────────────────────────--─

  /** FR-013: suspend the learner's enrollment only when NO live source covers the course any more. */
  private async suspendIfNoLiveSource(
    tenantId: string,
    accountId: string,
    courseId: string,
    now: Date,
  ): Promise<void> {
    const remaining = await this.entitlements.liveFor(tenantId, accountId, courseId);
    if (!anyLiveSource(remaining, now, 0)) {
      await this.access.suspend(tenantId, accountId, courseId);
    }
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new EntitlementForbiddenError();
    }
  }
}
