import {
  ConflictError,
  ForbiddenError,
  InvalidStateTransitionError,
  NotFoundError,
} from '@repo/shared-kernel';

export class CourseNotFoundError extends NotFoundError {
  constructor() {
    super('Course not found');
  }
}

export class NotCourseOwnerError extends ForbiddenError {
  constructor() {
    super('You are not allowed to manage this course');
  }
}

export class SlugTakenError extends ConflictError {
  constructor(slug: string) {
    super(`Course address "${slug}" is already in use`);
  }
}

/** The course was modified concurrently (optimistic-concurrency version mismatch) — retry. */
export class CourseConcurrencyError extends ConflictError {
  constructor() {
    super('The course was modified concurrently; please retry');
  }
}

/** Publishing is refused while required content is missing (409), naming the unmet requirements. */
export class CourseNotPublishableError extends InvalidStateTransitionError {
  constructor(readonly unmet: readonly string[]) {
    super(
      `Course cannot be published — unmet requirements: ${unmet.join(', ')}`,
      unmet.map((u) => ({ field: 'content', message: u })),
    );
  }
}

export class CannotEditPublishedStructureError extends InvalidStateTransitionError {
  constructor() {
    super('Curriculum structure can only be edited while the course is a draft');
  }
}
