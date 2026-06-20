import { DomainError } from '@repo/shared-kernel';

/**
 * These errors extend {@link DomainError} directly (rather than `ForbiddenError` /
 * `InvalidStateTransitionError`) only so each can carry its own stable, machine-readable `code`
 * literal: the shared subclasses fix `code` to a concrete string, so a sub-subclass cannot redeclare
 * it (TS2416). The HTTP mapping is unchanged — `kind: 'forbidden'` → 403 and
 * `kind: 'invalid_state_transition'` → 409 via `domain-error.mapper`. Same pattern as 035's
 * `EntitlementUnavailableError`.
 */

/**
 * A guardian-verification challenge was wrong/expired/already-used, or the recorded assurance was below
 * the verified-contact floor (FR-009). 403 `GUARDIAN_VERIFICATION_FAILED`.
 */
export class GuardianVerificationFailedError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'GUARDIAN_VERIFICATION_FAILED' as const;
  constructor(message = 'Guardian verification failed') {
    super(message, [{ field: 'challengeToken', message: 'guardian_verification_failed' }]);
  }
}

/** A guardian acted on a minor not actively linked to them (FR-011). 403 `NOT_YOUR_WARD`. */
export class NotYourWardError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'NOT_YOUR_WARD' as const;
  constructor() {
    super('No active guardian link to this minor', [
      { field: 'minorAccountId', message: 'not_your_ward' },
    ]);
  }
}

/** A banned-category purpose was attempted for a minor — refused unconditionally (FR-006). 403. */
export class MinorBannedCategoryError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'MINOR_BANNED_CATEGORY' as const;
  constructor(purpose: string) {
    super(`Purpose "${purpose}" is banned for minors and cannot be consented to`, [
      { field: 'purpose', message: 'minor_banned_category' },
    ]);
  }
}

/** A minor attempted to reach an adults-only feature (FR-008). 403 `MINOR_ACCESS_DENIED`. */
export class MinorAccessDeniedError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'MINOR_ACCESS_DENIED' as const;
  constructor() {
    super('This feature is not available to minors', [
      { field: 'age', message: 'minor_access_denied' },
    ]);
  }
}

/** Re-linking an already-active link / re-confirming / revoking a revoked link (409 `INVALID_STATE`). */
export class GuardianLinkStateError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'INVALID_STATE' as const;
  constructor(message: string) {
    super(message);
  }
}
