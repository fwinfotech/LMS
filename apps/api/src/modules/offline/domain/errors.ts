import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

/** The learner is not enrolled in (or permitted to access) the course (FR-002/012, 403). */
export class OfflineIndexForbiddenError extends ForbiddenError {
  constructor() {
    super('You are not enrolled in this course');
  }
}

/**
 * The lesson is not a published, non-deleted lesson of the course, or none of its referenced assets are
 * currently deliverable (FR-001/003, 404).
 */
export class LessonNotDownloadableError extends NotFoundError {
  constructor() {
    super('Lesson is not available for offline download');
  }
}
