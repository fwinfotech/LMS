import { DomainError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { GradebookForbiddenError, LearnerNotInCourseError } from './errors';

describe('gradebook typed errors (046, Art. X)', () => {
  it('GradebookForbiddenError is a forbidden (403) DomainError with a stable code', () => {
    const e = new GradebookForbiddenError();
    expect(e).toBeInstanceOf(DomainError);
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('GRADEBOOK_FORBIDDEN');
  });

  it('LearnerNotInCourseError is a not_found (404) DomainError with a stable code', () => {
    const e = new LearnerNotInCourseError();
    expect(e).toBeInstanceOf(DomainError);
    expect(e.kind).toBe('not_found');
    expect(e.code).toBe('LEARNER_NOT_IN_COURSE');
  });
});
