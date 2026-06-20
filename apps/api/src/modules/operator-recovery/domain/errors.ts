import { DomainError } from '@repo/shared-kernel';

/**
 * Recovery typed errors (053). Each extends `DomainError` directly so it can carry its own stable
 * machine-readable `code` literal (the shared concrete subclasses fix `code`, so a sub-subclass would hit
 * TS2416). The `kind` drives the HTTP mapping via the global domain-error mapper:
 *   forbidden→403, not_found→404, conflict→409, validation_failed→422.
 */

/** Caller lacks the platform-operator authority, or a cross-tenant reference (FR-012/014). 403. */
export class RecoveryForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'RECOVERY_FORBIDDEN' as const;

  constructor(message = 'Recovery requires the platform-operator authority.') {
    super(message);
  }
}

/** The parked entry / delivery / request is not in the caller's tenant (FR-012). 404. */
export class RecoveryNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'RECOVERY_NOT_FOUND' as const;

  constructor(message = 'Recovery item not found.') {
    super(message);
  }
}

/** The action cannot be performed in the entry's current state (e.g. already resolved). 409. */
export class InvalidRecoveryStateError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'INVALID_RECOVERY_STATE' as const;

  constructor(message = 'Recovery item is not in a recoverable state.') {
    super(message);
  }
}

/** Validation failure, including a bulk action over the safety ceiling (FR-016). 422. */
export class RecoveryValidationError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'RECOVERY_VALIDATION_FAILED' as const;

  constructor(message = 'Recovery request failed validation.') {
    super(message);
  }
}
