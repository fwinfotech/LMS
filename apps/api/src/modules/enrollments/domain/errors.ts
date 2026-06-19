import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

/** The course does not exist (in this org) or is not published — cannot enroll. */
export class CourseNotEnrollableError extends NotFoundError {
  constructor() {
    super('Course is not available for enrollment');
  }
}

export class EnrollmentNotFoundError extends NotFoundError {
  constructor() {
    super('Enrollment not found');
  }
}

export class EnrollForbiddenError extends ForbiddenError {
  constructor() {
    super('You are not allowed to manage this enrollment');
  }
}
