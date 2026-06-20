import { describe, expect, it } from 'vitest';

import { NonMemberPrerequisiteError, PrerequisiteCycleError } from './errors';
import { assertNoCycle, isProgramComplete, isUnlocked, programPercentage } from './value-objects';

describe('051 programPercentage', () => {
  it('returns 0 for a zero required total (never NaN)', () => {
    expect(programPercentage(0, 0)).toBe(0);
    expect(programPercentage(3, 0)).toBe(0);
  });

  it('rounds the required ratio', () => {
    expect(programPercentage(1, 3)).toBe(33);
    expect(programPercentage(2, 3)).toBe(67);
    expect(programPercentage(1, 2)).toBe(50);
  });

  it('never exceeds 100 even when done > total (e.g. right after a required course is removed)', () => {
    expect(programPercentage(3, 2)).toBe(100);
    expect(programPercentage(5, 0)).toBe(0); // total 0 dominates → 0, never NaN/Infinity
  });

  it('is 100 when all required complete', () => {
    expect(programPercentage(4, 4)).toBe(100);
  });
});

describe('051 isUnlocked', () => {
  it('is true for a member with no prerequisites', () => {
    expect(isUnlocked([], new Set())).toBe(true);
  });

  it('is true only when every prerequisite is completed', () => {
    expect(isUnlocked(['a'], new Set(['a']))).toBe(true);
    expect(isUnlocked(['a', 'b'], new Set(['a']))).toBe(false);
    expect(isUnlocked(['a', 'b'], new Set(['a', 'b']))).toBe(true);
  });
});

describe('051 isProgramComplete', () => {
  it('is true only when every REQUIRED course is completed', () => {
    expect(isProgramComplete(['a', 'b'], new Set(['a', 'b']))).toBe(true);
    expect(isProgramComplete(['a', 'b'], new Set(['a']))).toBe(false);
  });

  it('an empty required set is NOT complete', () => {
    expect(isProgramComplete([], new Set())).toBe(false);
  });
});

describe('051 assertNoCycle', () => {
  const members = new Set(['a', 'b', 'c']);

  it('accepts an acyclic edge set', () => {
    expect(() =>
      assertNoCycle(
        [
          { courseId: 'b', requiresCourseId: 'a' },
          { courseId: 'c', requiresCourseId: 'b' },
        ],
        members,
      ),
    ).not.toThrow();
  });

  it('throws PrerequisiteCycleError on a back-edge', () => {
    expect(() =>
      assertNoCycle(
        [
          { courseId: 'a', requiresCourseId: 'b' },
          { courseId: 'b', requiresCourseId: 'a' },
        ],
        members,
      ),
    ).toThrow(PrerequisiteCycleError);
  });

  it('throws PrerequisiteCycleError on a self-loop', () => {
    expect(() => assertNoCycle([{ courseId: 'a', requiresCourseId: 'a' }], members)).toThrow(
      PrerequisiteCycleError,
    );
  });

  it('throws NonMemberPrerequisiteError when an endpoint is not a member', () => {
    expect(() => assertNoCycle([{ courseId: 'a', requiresCourseId: 'z' }], members)).toThrow(
      NonMemberPrerequisiteError,
    );
  });
});
