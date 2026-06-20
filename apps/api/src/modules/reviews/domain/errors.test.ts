import { describe, expect, it } from 'vitest';

import {
  CourseNotFoundError,
  ResponseAlreadyExistsError,
  ReviewIneligibleError,
  ReviewModerationForbiddenError,
  ReviewNotFoundError,
  ReviewStateConflictError,
} from './errors';

describe('reviews domain errors map to the right kind/code', () => {
  it('ReviewIneligibleError is forbidden (403) and carries the specific reason', () => {
    const e = new ReviewIneligibleError('completion_required');
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('FORBIDDEN');
    expect(e.reason).toBe('completion_required');
    expect(e.details[0]).toEqual({ field: 'eligibility', message: 'completion_required' });
  });

  it('ReviewModerationForbiddenError is forbidden (403)', () => {
    expect(new ReviewModerationForbiddenError().kind).toBe('forbidden');
  });

  it('ReviewStateConflictError is conflict (409)', () => {
    expect(new ReviewStateConflictError('hidden').kind).toBe('conflict');
  });

  it('ResponseAlreadyExistsError is conflict (409)', () => {
    expect(new ResponseAlreadyExistsError().kind).toBe('conflict');
  });

  it('not-found errors are not_found (404)', () => {
    expect(new ReviewNotFoundError().kind).toBe('not_found');
    expect(new CourseNotFoundError().kind).toBe('not_found');
  });
});
