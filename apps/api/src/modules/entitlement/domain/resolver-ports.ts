import type { EntitlementRecord, EntitlementSourceKind, RevokeReason } from './entitlement.rules';

/** Input for an idempotent grant of one source's entitlement (039, FR-004). */
export interface GrantInput {
  readonly tenantId: string;
  readonly accountId: string;
  readonly courseId: string;
  readonly sourceKind: EntitlementSourceKind;
  readonly sourceRef: string;
  readonly now: Date;
}

/** Result of a grant attempt — `created` is false when the row already existed (idempotent re-fire). */
export interface GrantResult {
  readonly entitlementId: string;
  readonly created: boolean;
}

/**
 * The explicit, revocable entitlement store (039). Grant is idempotent on
 * `(tenant, account, course, sourceKind, sourceRef)` — a duplicate is a no-op, no second event. Revoke
 * flips `live`→`revoked` exactly once. Reads are tenant-scoped. The repository owns the outbox append so
 * the transition is announced exactly once in the same transaction as the state change (FR-009).
 */
export interface EntitlementRepository {
  grant(input: GrantInput): Promise<GrantResult>;
  /** Revoke one source's entitlement; returns true only on the first flip (no second event on re-fire). */
  revoke(
    tenantId: string,
    accountId: string,
    courseId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<boolean>;
  /** Revoke all live entitlements backed by a given source ref (e.g. all courses a subscription covers). */
  revokeBySourceRef(
    tenantId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<string[]>; // returns the affected courseIds
  /** The account+course's entitlement rows (live and revoked) for the resolver's combinator. */
  liveFor(tenantId: string, accountId: string, courseId: string): Promise<EntitlementRecord[]>;
  /** All live subscription entitlements whose period end + grace has elapsed (the expiry sweep). */
  findExpiredSubscriptions(now: Date, graceHours: number): Promise<EntitlementRecord[]>;
}

/** A learner's currently assigned seats (039 P4). */
export interface SeatGrantRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly accountId: string;
  readonly courseId: string;
  readonly state: 'assigned' | 'released';
}

export interface SeatGrantRepository {
  /** Idempotent assign on (tenant, account, course) while a seat is assigned; returns the seat grant. */
  assign(input: {
    tenantId: string;
    accountId: string;
    courseId: string;
    assignedBy: string;
    now: Date;
  }): Promise<{ seatGrant: SeatGrantRecord; created: boolean }>;
  findById(tenantId: string, id: string): Promise<SeatGrantRecord | null>;
  release(tenantId: string, id: string, now: Date): Promise<boolean>;
}

/**
 * Decides free-vs-paid (039, FR-002/FR-003). A course carries a PAID offering when there is an active
 * `billing_product` for it OR an active `billing_plan` that covers it (its `courseIds` includes the course
 * or it `coversAllCourses`). A course is FREE only when NEITHER exists — and only then is it never
 * constrained by the resolver. (A plan-only paid course has no product yet is genuinely paid: FR-002.)
 */
export interface CourseProductLookup {
  hasPaidOffering(tenantId: string, courseId: string): Promise<boolean>;
}

/** A settled refund's line items (029 → this). Identifies which resources were refunded (FR-015). */
export interface RefundReport {
  readonly purchaseRef: string; // the billing_invoice id of the original purchase
  readonly accountId: string;
  readonly refundedCourseIds: readonly string[];
  readonly full: boolean;
}

export interface RefundReportPort {
  /** The refund report for a settled refund, or null if none. The producer is 029's refund slice. */
  forRefund(tenantId: string, refundRef: string): Promise<RefundReport | null>;
}

/**
 * Drive 015's enrollment access (this → 015, FR-013). On last-source revocation the enrollment is set
 * `access_suspended` (the record is preserved, not withdrawn); on re-grant it is restored to `active`.
 */
export interface EnrollmentAccessPort {
  suspend(tenantId: string, accountId: string, courseId: string): Promise<void>;
  restore(tenantId: string, accountId: string, courseId: string): Promise<void>;
}

/** The courses a subscription plan covers, used to fan a subscription grant out to its courses. */
export interface SubscriptionCoverage {
  readonly courseIds: readonly string[];
  readonly coversAllCourses: boolean;
  readonly periodEnd: Date;
}

export interface SubscriptionLifecyclePort {
  /** The plan's covered courses + period end for a subscription, or null if unknown. */
  coverageFor(tenantId: string, subscriptionId: string): Promise<SubscriptionCoverage | null>;
}
