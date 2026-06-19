import { DomainError, ForbiddenError, NotFoundError } from '@repo/shared-kernel';

/**
 * Raised when a paid resource is refused because the account holds no live entitlement (039, FR-001/008).
 * A `forbidden` kind (→ 403) carrying the stable code `ENTITLEMENT_REQUIRED`, distinct from not-enrolled
 * (`404 NOT_FOUND`) and not-authorized (`403 FORBIDDEN`) so the learner gets an honest "you don't have
 * access to this paid course" signal. This is the code the rebound resolver surfaces on a `false` answer.
 */
export class EntitlementRequiredError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'ENTITLEMENT_REQUIRED' as const;

  constructor() {
    super('You do not have access to this course.');
  }
}

/** Seat assign/revoke requires an organization administrator (039 P4, FR-012). */
export class EntitlementForbiddenError extends ForbiddenError {
  constructor(message = 'Seat administration requires an administrator') {
    super(message);
  }
}

/** No such seat grant in this organization (039 P4). */
export class SeatGrantNotFoundError extends NotFoundError {
  constructor() {
    super('Seat grant not found');
  }
}

/** No seats available for the course/plan (039 P4) — `409`. Capacity accounting comes from 029. */
export class NoSeatsAvailableError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'NO_SEATS_AVAILABLE' as const;

  constructor() {
    super('No seats available for this course');
  }
}
