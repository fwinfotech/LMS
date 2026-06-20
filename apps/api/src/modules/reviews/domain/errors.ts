import { ConflictError, ForbiddenError, NotFoundError } from '@repo/shared-kernel';

/** The specific reason an eligibility check refused a review (FR-003, SC-004). */
export type IneligibleReason = 'not_enrolled' | 'completion_required' | 'course_not_in_org';

const REASON_MESSAGE: Record<IneligibleReason, string> = {
  not_enrolled: 'You must have an active enrollment in this course to review it',
  completion_required: 'You must complete this course before reviewing it',
  course_not_in_org: 'This course is not available in your organization',
};

/**
 * The requester is not eligible to review the course (403). Carries the machine-readable `reason` so
 * the caller is told exactly why (FR-003, SC-004). Extends ForbiddenError → kind `forbidden` → 403.
 */
export class ReviewIneligibleError extends ForbiddenError {
  constructor(readonly reason: IneligibleReason) {
    super(REASON_MESSAGE[reason], [{ field: 'eligibility', message: reason }]);
  }
}

/** The actor is not a moderator of the review's course (403) — not the owning instructor / org-admin. */
export class ReviewModerationForbiddenError extends ForbiddenError {
  constructor() {
    super('You are not allowed to moderate this review');
  }
}

/** Hide an already-hidden review, or restore an already-visible one (409). */
export class ReviewStateConflictError extends ConflictError {
  constructor(target: 'hidden' | 'visible') {
    super(`Review is already ${target}`);
  }
}

/** A response already exists for this review — at most one is allowed (409, INV-3). */
export class ResponseAlreadyExistsError extends ConflictError {
  constructor() {
    super('A response already exists for this review');
  }
}

/** No such review in the actor's organization (404). */
export class ReviewNotFoundError extends NotFoundError {
  constructor() {
    super('Review not found');
  }
}

/** No such course in the actor's organization (404). */
export class CourseNotFoundError extends NotFoundError {
  constructor() {
    super('Course not found');
  }
}
