import { DomainError } from '@repo/shared-kernel';

/**
 * GST typed errors (038, Art. X). These extend {@link DomainError} directly (rather than the shared
 * `ForbiddenError`/`ConflictError`/etc.) only so each can carry its own stable, machine-readable `code`
 * literal — the shared subclasses fix `code` to a concrete string, so a sub-subclass cannot redeclare it
 * (TS2416). The HTTP mapping is unchanged via `domain-error.mapper`: `forbidden`→403,
 * `invalid_state_transition`→409, `validation_failed`→422, `not_found`→404. Same pattern as 036's
 * guardian errors.
 */

/** Non-admin config write / reading another principal's invoice or document (FR-016). 403. */
export class GstForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'GST_FORBIDDEN' as const;
  constructor(message = 'Not authorized for this GST action') {
    super(message);
  }
}

/** Editing buyer details after the tax invoice is finalized (FR-019, issued-immutable). 409. */
export class GstInvalidStateError extends DomainError {
  readonly kind = 'invalid_state_transition' as const;
  readonly code = 'GST_INVALID_STATE' as const;
  constructor(message = 'The tax invoice is already finalized and cannot be changed') {
    super(message);
  }
}

/**
 * Finalization fails closed because no determinate place-of-supply could be resolved (FR-003, INV-3).
 * Surfaced on the finalize path (and reflected on document status) — NOT a buyer HTTP call. 422.
 */
export class PlaceOfSupplyUnknownError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'PLACE_OF_SUPPLY_UNKNOWN' as const;
  constructor() {
    super('Cannot finalize the tax invoice — the buyer place-of-supply is unknown', [
      { field: 'placeOfSupply', message: 'unknown_place_of_supply' },
    ]);
  }
}

/** Unknown invoice/credit-note in this organization (FR-015). 404. */
export class GstNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'GST_NOT_FOUND' as const;
  constructor(message = 'GST resource not found') {
    super(message);
  }
}
