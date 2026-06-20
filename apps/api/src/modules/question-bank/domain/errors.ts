import { DomainError } from '@repo/shared-kernel';

/**
 * 044 typed errors (Art. X). These extend {@link DomainError} directly (rather than the shared
 * `ConflictError`/`ValidationFailedError`/etc.) only so each can carry its own stable, machine-readable
 * `code` — the shared subclasses fix `code` and a sub-subclass cannot redeclare it (TS2416). HTTP mapping
 * via `domain-error.mapper`: conflict→409, validation_failed→422, not_found→404, forbidden→403.
 */

/** A pool section asks to draw more items than the pool holds (FR-006, INV-3). 409. */
export class PoolShortfallError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'POOL_SHORTFALL' as const;
  constructor(
    readonly eligibleCount: number,
    readonly drawCount: number,
  ) {
    super(`Pool holds ${eligibleCount} item(s) but the section draws ${drawCount}`, [
      { field: 'drawCount', message: 'pool_shortfall' },
    ]);
  }
}

/** A bank item / pool / rubric does not exist in this organization. 404. */
export class BankItemNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'BANK_ITEM_NOT_FOUND' as const;
  constructor(message = 'Resource not found') {
    super(message);
  }
}

/** A non-owner / non-admin attempts an authoring or grading action (FR-015, INV-11). 403. */
export class QuestionBankForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'QUESTION_BANK_FORBIDDEN' as const;
  constructor(message = 'This action requires the owning instructor or an administrator') {
    super(message);
  }
}
