import {
  ForbiddenError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationFailedError,
} from '@repo/shared-kernel';

export class LessonNotFoundError extends NotFoundError {
  constructor() {
    super('Lesson not found');
  }
}

export class NotCourseOwnerError extends ForbiddenError {
  constructor() {
    super('You are not allowed to manage this course');
  }
}

/** Publishing a lesson is refused (409) — no content, or a referenced asset is not yet available. */
export class LessonNotPublishableError extends InvalidStateTransitionError {
  constructor(readonly unmet: readonly string[]) {
    super(
      `Lesson cannot be published — ${unmet.join(', ')}`,
      unmet.map((u) => ({ field: 'content', message: u })),
    );
  }
}

export class CannotEditPublishedLessonError extends InvalidStateTransitionError {
  constructor() {
    super('Lesson content can only be restructured while the lesson is a draft');
  }
}

export class PrerequisiteCycleError extends ValidationFailedError {
  constructor() {
    super('Prerequisites would form a cycle', [
      { field: 'prerequisiteIds', message: 'cycle detected' },
    ]);
  }
}
