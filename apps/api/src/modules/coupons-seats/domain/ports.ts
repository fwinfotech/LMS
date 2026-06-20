/** Ports (041, Art. XII). Infrastructure implements these; the application depends only on the interfaces. */

export type CouponKind = 'percent' | 'fixed';
export type CouponScope = 'any' | 'course' | 'category';

/** A coupon as the domain sees it (mapped from the persisted row). */
export interface CouponRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly code: string;
  readonly kind: CouponKind;
  readonly percentBps: number | null;
  readonly amountCents: number | null;
  readonly currency: string;
  readonly scope: CouponScope;
  readonly courseId: string | null;
  readonly categoryId: string | null;
  readonly expiresAt: Date | null;
  readonly maxRedemptions: number | null;
  readonly maxPerLearner: number | null;
  readonly redeemedCount: number;
  readonly active: boolean;
}

export interface CreateCouponInput {
  readonly id: string;
  readonly tenantId: string;
  readonly code: string;
  readonly kind: CouponKind;
  readonly percentBps: number | null;
  readonly amountCents: number | null;
  readonly currency: string;
  readonly scope: CouponScope;
  readonly courseId: string | null;
  readonly categoryId: string | null;
  readonly expiresAt: Date | null;
  readonly maxRedemptions: number | null;
  readonly maxPerLearner: number | null;
}

export interface CouponRepository {
  create(input: CreateCouponInput): Promise<CouponRecord>;
  findByCode(tenantId: string, code: string): Promise<CouponRecord | null>;
  findById(tenantId: string, id: string): Promise<CouponRecord | null>;
  list(
    tenantId: string,
    filter: { active?: boolean; scope?: CouponScope; page: number; pageSize: number },
  ): Promise<{ items: CouponRecord[]; total: number }>;
  /** Settled-redemption count for the (tenant, coupon, learner) pair — used for the per-learner cap. */
  countRedemptionsForLearner(
    tenantId: string,
    couponId: string,
    learnerId: string,
  ): Promise<number>;
}

/** A billing invoice as 041 reads/writes it for coupon application (a thin view over 029's BillingInvoice). */
export interface OpenInvoiceView {
  readonly id: string;
  readonly tenantId: string;
  readonly subscriberId: string;
  readonly courseId: string | null;
  readonly status: string;
  readonly currency: string;
  readonly couponId: string | null;
  readonly discountCents: number;
}

/** Reads/updates the learner's OPEN course invoice + the course product price (029 BillingInvoice/Product). */
export interface InvoiceCouponPort {
  findOpenCourseInvoice(
    tenantId: string,
    subscriberId: string,
    courseId: string,
  ): Promise<OpenInvoiceView | null>;
  /** The full (undiscounted) price for the course's active product, or null if no paid product. */
  productPriceCents(tenantId: string, courseId: string): Promise<number | null>;
  /** Set the applied coupon + recompute amountCents = price − discount on the open invoice. */
  applyDiscount(
    tenantId: string,
    invoiceId: string,
    couponId: string,
    discountCents: number,
    amountCents: number,
  ): Promise<void>;
  /** Clear the coupon and restore amountCents to the full price. */
  clearDiscount(tenantId: string, invoiceId: string, amountCents: number): Promise<void>;
}

/** A persisted seat pool. */
export interface SeatPoolRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly totalSeats: number;
  readonly assignedSeats: number;
  readonly currency: string;
}

export interface SeatPoolRepository {
  create(input: {
    id: string;
    tenantId: string;
    courseId: string;
    totalSeats: number;
    currency: string;
    purchasedInvoiceId: string | null;
  }): Promise<SeatPoolRecord>;
  findById(tenantId: string, poolId: string): Promise<SeatPoolRecord | null>;
  list(
    tenantId: string,
    filter: { courseId?: string; page: number; pageSize: number },
  ): Promise<{ items: SeatPoolRecord[]; total: number }>;
}

export interface SeatAssignmentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly poolId: string;
  readonly courseId: string;
  readonly learnerId: string;
  readonly status: 'assigned' | 'revoked';
  readonly enrollmentId: string | null;
}

/**
 * The seat-assignment + pool-counter store. `assignUnderLock`/`revokeUnderLock` run the pool FOR UPDATE row
 * lock + the counter mutation + the assignment write + the outbox append in ONE transaction so the pool is
 * never oversubscribed under concurrency and the counter reconciles (INV-SEAT-RECONCILE/IDEMPOTENT).
 */
export interface SeatAssignmentRepository {
  /** Existing ACTIVE assignment for (tenant, pool, learner), or null. */
  findActive(
    tenantId: string,
    poolId: string,
    learnerId: string,
  ): Promise<SeatAssignmentRecord | null>;
  /**
   * Atomically: lock the pool, refuse if assignedSeats >= totalSeats (caller maps to exhausted), create a
   * new ACTIVE assignment (or return the existing one idempotently), increment assignedSeats. Returns the
   * assignment + whether a seat was newly consumed. `created=false` means an existing active assignment was
   * returned (no extra seat consumed). Throws `poolExhausted=true`-style via the caller's check.
   */
  assignUnderLock(input: {
    assignmentId: string;
    tenantId: string;
    poolId: string;
    courseId: string;
    learnerId: string;
    now: Date;
  }): Promise<{ assignment: SeatAssignmentRecord; created: boolean; exhausted: boolean }>;
  /** Persist the enrollment id on a freshly-created assignment (after enroll succeeds). */
  setEnrollmentId(tenantId: string, assignmentId: string, enrollmentId: string): Promise<void>;
  /**
   * Atomically: lock the pool, flip the active assignment to revoked + revokedAt, decrement assignedSeats,
   * append the SeatRevoked event. Returns the revoked assignment, or null if there was no active one.
   */
  revokeUnderLock(input: {
    tenantId: string;
    poolId: string;
    learnerId: string;
    now: Date;
  }): Promise<SeatAssignmentRecord | null>;
  /** Count of active assignments for a pool (reconciliation/test support). */
  countActive(tenantId: string, poolId: string): Promise<number>;
  /** True iff the learner holds ANY active seat for the course (entitlement read, FR-014). */
  hasActiveForCourse(tenantId: string, accountId: string, courseId: string): Promise<boolean>;
}

export interface TrialRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly learnerId: string;
  readonly courseId: string;
  readonly status: 'active' | 'lapsed' | 'converted';
  readonly startsAt: Date;
  readonly expiresAt: Date;
  readonly enrollmentId: string | null;
}

export interface TrialRepository {
  create(input: {
    id: string;
    tenantId: string;
    learnerId: string;
    courseId: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<{ trial: TrialRecord; created: boolean }>;
  setEnrollmentId(tenantId: string, trialId: string, enrollmentId: string): Promise<void>;
  findForLearnerCourse(
    tenantId: string,
    learnerId: string,
    courseId: string,
  ): Promise<TrialRecord | null>;
  listForLearner(tenantId: string, learnerId: string): Promise<TrialRecord[]>;
  /** Live-active (status='active' AND expiresAt > now) seat for the entitlement read. */
  hasLiveTrial(tenantId: string, learnerId: string, courseId: string, now: Date): Promise<boolean>;
  /** FOR UPDATE SKIP LOCKED sweep over due active trials → flip to lapsed + emit TrialLapsed. Idempotent. */
  sweepDue(now: Date): Promise<number>;
}

/** FR-018 membership gate — true iff an active Account in the tenant. */
export interface MemberLookup {
  isActiveMember(tenantId: string, accountId: string): Promise<boolean>;
}

/**
 * Buys a seat pool by opening + settling a course BillingInvoice of `price * totalSeats` via 029 (one
 * exactly-once payment). Returns the price and the settled invoice id so the pool records `purchasedInvoiceId`.
 */
export interface SeatBillingPort {
  /** The course's active product price (paise), or null if no paid product. */
  productPriceCents(tenantId: string, courseId: string): Promise<number | null>;
  /** Open + settle a one-shot invoice for the pool purchase; returns the settled BillingInvoice id. */
  settlePoolPurchase(input: {
    tenantId: string;
    buyerId: string;
    courseId: string;
    totalSeats: number;
    priceCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<{ invoiceId: string }>;
}

/** Resolves a course's category for matching scope='category' coupons (null if none). */
export interface CourseCategoryLookup {
  categoryOf(tenantId: string, courseId: string): Promise<string | null>;
}
