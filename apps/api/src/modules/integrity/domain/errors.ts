import { DomainError } from '@repo/shared-kernel';

/**
 * 045 typed domain errors. Each declares its `kind` (drives the HTTP status mapping) and a machine code.
 * The consent-required error is the heart of the biometric-proctoring gate: an org mandate never
 * substitutes for the learner's own consent (FR-007).
 */

/** Monitored attempt cannot start because the learner has not consented to personal-data capture. */
export class ProctoringConsentRequiredError extends DomainError {
  readonly kind = 'consent_required' as const;
  readonly code = 'consent.proctoring_required' as const;
  constructor() {
    super(
      'This assessment is monitored and requires your consent to webcam/identity capture before you can start. Grant the proctoring-capture consent to begin, or contact your instructor.',
    );
  }
}

/** A monitored session was requested for an assessment whose policy does not require monitoring. */
export class MonitoringNotRequiredError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'integrity.monitoring_not_required' as const;
  constructor() {
    super('This assessment does not require attempt monitoring');
  }
}

/** A monitored session has already been started for this attempt. */
export class SessionAlreadyStartedError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'integrity.session_already_started' as const;
  constructor() {
    super('A monitored session is already in progress for this attempt');
  }
}

/** Acknowledge was attempted on a report that is not in a `held` state. */
export class NotHeldError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'integrity.not_held' as const;
  constructor() {
    super('This integrity report is not held');
  }
}

/** The fail-closed grading gate: auto-grade is refused while a report is held / a check is incomplete. */
export class IntegrityHoldError extends DomainError {
  readonly kind = 'conflict' as const;
  readonly code = 'integrity.held' as const;
  constructor(
    message = 'This submission is held by its integrity report and cannot be auto-graded until a grader reviews it',
  ) {
    super(message);
  }
}

/** Resource-scoped authorization failure (not the course owner/admin, or not the owning learner). */
export class IntegrityForbiddenError extends DomainError {
  readonly kind = 'forbidden' as const;
  readonly code = 'integrity.forbidden' as const;
  constructor(message = 'This action requires the owning instructor or an administrator') {
    super(message);
  }
}

/** No integrity report exists yet for the submission, or it is not in this tenant. */
export class IntegrityReportNotFoundError extends DomainError {
  readonly kind = 'not_found' as const;
  readonly code = 'integrity.report_not_found' as const;
  constructor(message = 'No integrity report found for this submission') {
    super(message);
  }
}
