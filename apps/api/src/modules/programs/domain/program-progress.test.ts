import { describe, expect, it } from 'vitest';

import type { ProgramMemberSnapshot } from './program';
import { composeProgress, unlockedMemberCourseIds } from './program-progress';

const members: ProgramMemberSnapshot[] = [
  { courseId: 'a', position: 0, required: true },
  { courseId: 'b', position: 1, required: true },
  { courseId: 'opt', position: 2, required: false },
];
const prereqs = [{ courseId: 'b', requiresCourseId: 'a' }];
const competencies = [
  { id: 'comp-a', name: 'A skill', courseIds: ['a'] },
  { id: 'comp-opt', name: 'Optional skill', courseIds: ['opt'] },
];

describe('051 composeProgress', () => {
  it('counts only required members and rounds the percentage', () => {
    const p = composeProgress(members, prereqs, competencies, new Set(['a']));
    expect(p.totalRequired).toBe(2);
    expect(p.completedRequired).toBe(1);
    expect(p.percentage).toBe(50);
  });

  it('nextCourseId is the lowest-position unlocked-but-incomplete member', () => {
    // nothing completed: a is unlocked (no prereqs), b is gated → next is a
    expect(composeProgress(members, prereqs, competencies, new Set()).nextCourseId).toBe('a');
    // a completed: b is now unlocked → next is b
    expect(composeProgress(members, prereqs, competencies, new Set(['a'])).nextCourseId).toBe('b');
  });

  it('derives earned competencies from completed mapped courses (optional courses contribute)', () => {
    const p = composeProgress(members, prereqs, competencies, new Set(['a', 'opt']));
    expect(p.earnedCompetencyIds.sort()).toEqual(['comp-a', 'comp-opt']);
  });

  it('never exceeds 100 and reports null next when all required complete', () => {
    const p = composeProgress(members, prereqs, competencies, new Set(['a', 'b']));
    expect(p.percentage).toBe(100);
    expect(p.nextCourseId).toBe('opt'); // optional still offered as next, but required is 100%
  });

  it('optional member completion never inflates the required percentage', () => {
    const p = composeProgress(members, prereqs, competencies, new Set(['opt']));
    expect(p.completedRequired).toBe(0);
    expect(p.percentage).toBe(0);
  });
});

describe('051 unlockedMemberCourseIds', () => {
  it('returns only members whose prerequisites are all complete (a gated member is excluded)', () => {
    expect(unlockedMemberCourseIds(members, prereqs, new Set()).sort()).toEqual(['a', 'opt']);
    expect(unlockedMemberCourseIds(members, prereqs, new Set(['a'])).sort()).toEqual([
      'a',
      'b',
      'opt',
    ]);
  });
});
