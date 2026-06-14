import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

/** The learner is not enrolled in the course (FR: progress only for enrolled learners). */
export class ProgressForbiddenError extends ForbiddenError {
  constructor() {
    super('You must be enrolled to record progress in this course');
  }
}

/** The lesson is not a published lesson of the course, so it cannot be completed. */
export class LessonNotCompletableError extends NotFoundError {
  constructor() {
    super('Lesson is not available for completion');
  }
}
