import { describe, expect, it } from 'vitest';

import { qk } from './query-keys';

describe('query keys', () => {
  it('namespaces each domain stably', () => {
    expect(qk.enrollments()).toEqual(['enrollments']);
    expect(qk.course('c1')).toEqual(['course', 'c1']);
    expect(qk.courseLearn('c1')).toEqual(['course', 'c1', 'learn']);
    expect(qk.courseProgress('c1')).toEqual(['course', 'c1', 'progress']);
    expect(qk.catalog('react')).toEqual(['catalog', 'react']);
  });

  it('course progress keys are scoped per course (precise invalidation)', () => {
    expect(qk.courseProgress('a')).not.toEqual(qk.courseProgress('b'));
  });
});
