import { DomainError } from '@repo/shared-kernel';

/**
 * 041 typed errors (Art. X). These extend {@link DomainError} directly (rather than the shared
 * `ForbiddenError`/`ConflictError`/etc.) only so each can carry its own stable, machine-readable `code` and
 * `reason` literal — the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416).
 * The HTTP mapping is unchanged via `domain-error.mapper`: forbidden→403, conflict→409,
 * invalid_state_transition→409, validation_failed→422, not_found→404. Same pattern as 038 GST / 036 guardian.
 */

/** Non-admin attempting a coupon/seat/trial admin action (FR-015). 403. */
export class CouponsSeatsForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'COUPONS_SEATS_FORBIDDEN' as const;
  constructor(message = 'This action requires an organization administrator') {
    super(message);
  }
}

/** Unknown resource in this organization (pool, course, invoice). 404. */
export class CouponsSeatsNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'COUPONS_SEATS_NOT_FOUND' as const;
  constructor(message = 'Resource not found') {
    super(message);
  }
}

/** A coupon code already exists for this organization (FR-001). 409. */
export class CouponCodeTakenError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_CODE_TAKEN' as const;
  readonly reason = 'coupon_code_taken' as const;
  constructor(message = 'A coupon with this code already exists') {
    super(message);
  }
}

/** The applied code is unknown or inactive for this organization. 422. */
export class CouponNotFoundError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'COUPON_NOT_FOUND' as const;
  readonly reason = 'coupon_not_found' as const;
  constructor(message = 'No such coupon') {
    super(message, [{ field: 'code', message: 'coupon_not_found' }]);
  }
}

/** The code has passed its expiry (FR-002). 409. */
export class CouponExpiredError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_EXPIRED' as const;
  readonly reason = 'coupon_expired' as const;
  constructor(message = 'This coupon has expired') {
    super(message);
  }
}

/** The code does not apply to this purchase's course/category (FR-003). 409. */
export class CouponOutOfScopeError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_OUT_OF_SCOPE' as const;
  readonly reason = 'coupon_out_of_scope' as const;
  constructor(message = 'This coupon does not apply to this purchase') {
    super(message);
  }
}

/** The code's total-redemption cap is reached (FR-002, SC-009). 409. */
export class CouponExhaustedError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_REDEMPTION_EXHAUSTED' as const;
  readonly reason = 'coupon_redemption_exhausted' as const;
  constructor(message = 'This coupon has no redemptions left') {
    super(message);
  }
}

/** The applying learner's per-learner cap is reached (FR-002). 409. */
export class CouponPerLearnerCapError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_PER_LEARNER_CAP_REACHED' as const;
  readonly reason = 'coupon_per_learner_cap_reached' as const;
  constructor(message = 'You have already used this coupon the maximum number of times') {
    super(message);
  }
}

/** An attempt to combine two codes on one purchase (FR-005, no stacking). 409. */
export class CouponStackingError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'COUPON_STACKING_NOT_ALLOWED' as const;
  readonly reason = 'coupon_stacking_not_allowed' as const;
  constructor(message = 'Only one coupon may be applied per purchase') {
    super(message);
  }
}

/** The seat pool has no available seats (FR-009). 409. */
export class SeatPoolExhaustedError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'SEAT_POOL_EXHAUSTED' as const;
  readonly reason = 'pool_exhausted' as const;
  constructor(message = 'This seat pool has no available seats') {
    super(message);
  }
}

/** The assignment target is not an active member of the organization (FR-018). 409. */
export class LearnerNotMemberError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'LEARNER_NOT_MEMBER' as const;
  readonly reason = 'learner_not_member' as const;
  constructor(message = 'The learner is not an active member of this organization') {
    super(message);
  }
}

/** No active seat assignment for the learner in the pool (FR-010). 404. */
export class SeatAssignmentNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'SEAT_ASSIGNMENT_NOT_FOUND' as const;
  readonly reason = 'seat_assignment_not_found' as const;
  constructor(message = 'No active seat assignment for this learner') {
    super(message);
  }
}

/** The learner already has a trial of this offering (FR-011). 409. */
export class TrialAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'TRIAL_ALREADY_USED' as const;
  readonly reason = 'trial_already_used' as const;
  constructor(message = 'A trial of this course has already been used') {
    super(message);
  }
}

/** A request with a non-positive seat count or an otherwise-invalid body. 422. */
export class CouponsSeatsValidationError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'COUPONS_SEATS_VALIDATION_FAILED' as const;
  constructor(message: string, field: string) {
    super(message, [{ field, message }]);
  }
}
