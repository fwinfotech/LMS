import { DomainError, type ErrorDetail } from '@repo/shared-kernel';

/**
 * 051 typed domain errors. Each extends `DomainError` directly and declares BOTH its HTTP `kind` (which
 * the presentation filter maps to a status: forbidden → 403, not_found → 404, conflict → 409,
 * validation_failed → 422) AND a stable, feature-specific machine-readable `code` (Art. X).
 */

/** 404 — the program does not exist (in this tenant). */
export class ProgramNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'PROGRAM_NOT_FOUND' as const;
  constructor() {
    super('Program not found');
  }
}

/** 403 — the actor may not perform this action on the program (not author/admin, or not own). */
export class ProgramForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'PROGRAM_FORBIDDEN' as const;
  constructor(message = 'Not allowed to perform this action on the program') {
    super(message);
  }
}

/** 409 — a proposed member course is not eligible (does not exist / not published / other tenant). */
export class MemberNotEligibleError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'MEMBER_NOT_ELIGIBLE' as const;
  constructor(readonly courseId: string) {
    super(
      `Course ${courseId} cannot be a program member — it must exist, be published, and be same-tenant`,
    );
  }
}

/** 409 — membership/prerequisites/competencies can only be edited while the program is a draft. */
export class ProgramNotDraftError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'PROGRAM_NOT_DRAFT' as const;
  constructor() {
    super('A program can only have its membership edited while it is a draft');
  }
}

/** 409 — publish refused: the required-content rule (a title + ≥1 member) is unmet. */
export class ProgramNotPublishableError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'PROGRAM_NOT_PUBLISHABLE' as const;
  constructor(readonly unmet: readonly string[]) {
    super(
      `Program cannot be published — unmet requirements: ${unmet.join(', ')}`,
      unmet.map((u): ErrorDetail => ({ field: 'content', message: u })),
    );
  }
}

/** 403 — the program is not available to this learner (not published / different organization). */
export class ProgramNotEnrollableError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'PROGRAM_NOT_ENROLLABLE' as const;
  constructor() {
    super('Program is not available for enrollment');
  }
}

/** 403 (GATE) — a program credential cannot be issued before the required member set is complete. */
export class ProgramNotCompletedError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'PROGRAM_NOT_COMPLETED' as const;
  constructor() {
    super('Program credential cannot be issued — the program is not yet complete');
  }
}

/** 409 — the proposed prerequisite edge set forms a cycle. */
export class PrerequisiteCycleError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'PREREQUISITE_CYCLE' as const;
  constructor() {
    super('Program prerequisites cannot form a cycle');
  }
}

/** 422 — a prerequisite (or competency map) endpoint is not a member of the program. */
export class NonMemberPrerequisiteError extends DomainError {
  readonly kind = 'validation_failed' as const;
  readonly code = 'NON_MEMBER_PREREQUISITE' as const;
  constructor(message = 'A prerequisite endpoint must be a member of the program') {
    super(message);
  }
}
