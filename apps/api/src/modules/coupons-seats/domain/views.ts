/** Read models (041). Computed on read; never stored. */

/** The always-reconciling pool view (SC-002): total = assigned + available. */
export interface SeatPoolView {
  readonly id: string;
  readonly courseId: string;
  readonly totalSeats: number;
  readonly assignedSeats: number;
  readonly availableSeats: number;
}

/** The discounted-amount preview returned when a learner applies a code to an open invoice. */
export interface CouponPreview {
  readonly couponId: string | null;
  readonly code: string | null;
  readonly originalCents: number;
  readonly discountCents: number;
  readonly amountDueCents: number;
}

export interface SeatAssignmentView {
  readonly assignmentId: string;
  readonly poolId: string;
  readonly learnerId: string;
  readonly courseId: string;
  readonly status: 'assigned' | 'revoked';
  readonly availableSeats: number;
}

export interface TrialView {
  readonly trialId: string;
  readonly courseId: string;
  readonly status: 'active' | 'lapsed' | 'converted';
  readonly startsAt: string;
  readonly expiresAt: string;
}
