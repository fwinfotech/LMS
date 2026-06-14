/**
 * Transport-agnostic domain error taxonomy (Art. II, X, XII). The presentation layer maps `kind`
 * to an HTTP status (403/409/422/...) — the domain never knows about HTTP.
 */
export type DomainErrorKind =
  | 'validation_failed' // -> 422
  | 'unauthorized' // -> 401
  | 'forbidden' // -> 403
  | 'consent_required' // -> 403 (Art. VI)
  | 'not_found' // -> 404
  | 'conflict' // -> 409
  | 'invalid_state_transition' // -> 409
  | 'rate_limited' // -> 429
  | 'internal'; // -> 500

export interface ErrorDetail {
  readonly field?: string;
  readonly message: string;
}

export abstract class DomainError extends Error {
  abstract readonly kind: DomainErrorKind;
  /** Stable, machine-readable code, e.g. "CONSENT_REQUIRED" (Art. X). */
  abstract readonly code: string;
  readonly details: readonly ErrorDetail[];

  constructor(message: string, details: readonly ErrorDetail[] = []) {
    super(message);
    this.name = new.target.name;
    this.details = details;
  }
}

export class ValidationFailedError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'VALIDATION_FAILED' as const;
}

export class UnauthorizedError extends DomainError {
  readonly kind = 'unauthorized' as const;
  readonly code = 'UNAUTHORIZED' as const;
}

export class ForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'FORBIDDEN' as const;
}

/** Raised when a personal-data flow lacks the required consent (Art. VI). */
export class ConsentRequiredError extends DomainError {
  readonly kind = 'consent_required' as const;
  readonly code = 'CONSENT_REQUIRED' as const;
}

export class NotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'NOT_FOUND' as const;
}

export class ConflictError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'CONFLICT' as const;
}

export class InvalidStateTransitionError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'INVALID_STATE_TRANSITION' as const;
}

export class RateLimitedError extends DomainError {
  readonly kind = 'rate_limited' as const;
  readonly code = 'RATE_LIMITED' as const;
}

export const isDomainError = (e: unknown): e is DomainError => e instanceof DomainError;
