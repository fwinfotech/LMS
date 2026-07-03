import { describe, expect, it } from 'vitest';

import {
  buildSubmissionAnswers,
  canSubmit,
  mapAssessmentList,
  mapSubmissions,
  mapTake,
  type TakeView,
} from './assessments';

const closedTake: TakeView = {
  id: 'a1',
  courseId: 'c1',
  title: 'Q',
  dueAt: '2020-01-01',
  timeLimitMinutes: null,
  maxAttempts: 1,
  closed: true,
  questions: [{ id: 'q1', position: 0, type: 'mcq', prompt: 'p', choices: ['A'], points: 1 }],
};

const garbage: unknown[] = [null, undefined, 0, 'x', true, [], {}, { data: null }, { data: 'no' }];

describe('assessments invariants', () => {
  it('ENVELOPE-SAFE: mappers never throw on garbage', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapAssessmentList(g))).toBe(true);
      expect(Array.isArray(mapSubmissions(g))).toBe(true);
      expect(Array.isArray(mapTake(g).questions)).toBe(true);
    }
  });

  it('NO-SUBMIT-WHEN-CLOSED: a closed assessment can never be submitted', () => {
    expect(canSubmit(closedTake, { q1: ['A'] })).toBe(false);
  });

  it('NO-STRAY-ANSWERS: only answers for questions in the take are ever submitted', () => {
    const built = buildSubmissionAnswers(closedTake, { q1: ['A'], ghost: ['x'] });
    expect(built.every((a) => a.questionId === 'q1')).toBe(true);
  });
});
