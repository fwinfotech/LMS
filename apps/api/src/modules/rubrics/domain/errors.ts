import { DomainError } from '@repo/shared-kernel';

/**
 * 044 rubric grading errors (Art. X). Extend {@link DomainError} directly to carry a stable machine code.
 * HTTP mapping: conflict→409, validation_failed→422.
 */

/** A rubric grade was submitted without exactly one level per criterion (FR-013, INV-6). 409. */
export class RubricIncompleteError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'RUBRIC_INCOMPLETE' as const;
  constructor(message = 'Every criterion must have exactly one selected level') {
    super(message, [{ field: 'selections', message: 'incomplete' }]);
  }
}

/** A selection references a level that does not belong to its criterion. 422. */
export class RubricLevelMismatchError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'RUBRIC_LEVEL_MISMATCH' as const;
  constructor(message = 'A selected level does not belong to its criterion') {
    super(message, [{ field: 'selections', message: 'level_mismatch' }]);
  }
}
