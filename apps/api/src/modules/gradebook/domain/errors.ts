import { DomainError } from '@repo/shared-kernel';

/**
 * Gradebook typed errors (046, Art. X). They extend {@link DomainError} directly (rather than the shared
 * `ForbiddenError`/`NotFoundError`) only so each carries its own stable, machine-readable `code` literal —
 * the shared subclasses fix `code`, so a sub-subclass cannot redeclare it (TS2416). The HTTP mapping is
 * unchanged via the shared `domain-error.mapper`: `forbidden`→403, `not_found`→404. Same pattern as 038's
 * GST errors and 036's guardian errors.
 */

/**
 * A learner (role below instructor), or an instructor reaching a course they do not own, or any
 * cross-tenant / soft-deleted course (FR-006, INV-2/INV-3). Surfaced as 403 — never 404 — so that the
 * existence of a course in another org is not leaked (the tenant filter simply returns no course).
 */
export class GradebookForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'GRADEBOOK_FORBIDDEN' as const;
  constructor(message = 'You are not authorized to view this course gradebook') {
    super(message);
  }
}

/**
 * The drill-down target learner is not enrolled in the (in-scope) course (FR-005). 404 — "no such
 * learner in this course" — which does not reveal whether the account exists elsewhere.
 */
export class LearnerNotInCourseError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'LEARNER_NOT_IN_COURSE' as const;
  constructor(message = 'No such learner in this course') {
    super(message);
  }
}
