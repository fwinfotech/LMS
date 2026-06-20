import { DomainError } from '@repo/shared-kernel';

/**
 * 049 typed errors (Art. X). These extend {@link DomainError} directly (rather than the shared
 * `ForbiddenError`/`ConflictError`) only so each carries its own stable, machine-readable `code` literal
 * — the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416). The HTTP mapping is
 * unchanged via `domain-error.mapper`: `forbidden`→403, `invalid_state_transition`→409,
 * `not_found`→404. Same pattern as 038's GST errors.
 *
 * `ForbiddenError` (403) and `NotFoundError` (404) from `@repo/shared-kernel` are reused directly for the
 * not-a-participant / not-the-author / not-a-moderator and missing-resource cases.
 */

/** An author edit attempted after the per-org edit window closed (FR-010, INV-8). 409. */
export class EditWindowClosedError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'EDIT_WINDOW_CLOSED' as const;
  constructor(message = 'The edit window for this item has closed') {
    super(message);
  }
}

/** A direct message to a member the sender is not permitted to contact (FR-007, INV-6). 403. */
export class DmNotPermittedError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'DM_NOT_PERMITTED' as const;
  constructor(message = 'You are not permitted to message this member') {
    super(message);
  }
}

/** A moderation action that does not match the target's current state, e.g. restore a visible item. 409. */
export class InvalidModerationTransitionError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'INVALID_MODERATION_TRANSITION' as const;
  constructor(message = 'Invalid moderation transition for this item') {
    super(message);
  }
}

/** Resolving a report that is already resolved/dismissed (FR-016). 409. */
export class ReportAlreadyResolvedError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'REPORT_ALREADY_RESOLVED' as const;
  constructor(message = 'This report has already been resolved') {
    super(message);
  }
}
