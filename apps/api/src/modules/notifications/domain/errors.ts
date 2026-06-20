import { DomainError } from '@repo/shared-kernel';

/**
 * 033 notification typed errors (Art. X). These extend {@link DomainError} directly (rather than the
 * shared `ForbiddenError`/`ConflictError`) only so each carries its own stable, machine-readable `code`
 * literal — the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416). HTTP mapping
 * is via `domain-error.mapper`: `forbidden`→403, `conflict`→409.
 */

/** A PUT that attempts to mute a REQUIRED service category — required categories are non-mutable. 409. */
export class RequiredCategoryNotMutableError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'NOTIFICATION_REQUIRED_CATEGORY_NOT_MUTABLE' as const;
  constructor(category: string) {
    super(`The "${category}" category is a required service message and cannot be muted`, [
      { field: 'category', message: 'required_category_not_mutable' },
    ]);
  }
}

/** Caller may not announce to this organization / course (admin or course instructor only). 403. */
export class AnnouncementForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'NOTIFICATION_ANNOUNCEMENT_FORBIDDEN' as const;
  constructor(message = 'You are not authorized to announce to this audience') {
    super(message);
  }
}
