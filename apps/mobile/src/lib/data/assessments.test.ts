import { describe, expect, it } from 'vitest';

import {
  answeredCount,
  type AnswerMap,
  buildSubmissionAnswers,
  canSubmit,
  mapAssessmentList,
  mapSubmissions,
  mapTake,
  type TakeView,
} from './assessments';

describe('mapAssessmentList', () => {
  it('maps items and drops rows without an id', () => {
    const list = mapAssessmentList({
      data: [
        { id: 'a1', title: 'Quiz', published: true, questionCount: 3, dueAt: '2026-02-01' },
        { title: 'no id' },
      ],
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'a1', questionCount: 3 });
  });
});

describe('mapTake', () => {
  it('maps questions and extracts string/object choices, withholding keys', () => {
    const take = mapTake({
      data: {
        id: 'a1',
        courseId: 'c1',
        title: 'Quiz',
        maxAttempts: 2,
        closed: false,
        questions: [
          { id: 'q1', position: 0, type: 'mcq', prompt: 'Pick', options: ['A', 'B'], points: 1 },
          {
            id: 'q2',
            position: 1,
            type: 'mcq',
            prompt: 'Pick2',
            options: [{ label: 'X' }],
            points: 1,
          },
          { id: 'q3', position: 2, type: 'numeric', prompt: 'Num', points: 2 },
        ],
      },
    });
    expect(take.questions[0]?.choices).toEqual(['A', 'B']);
    expect(take.questions[1]?.choices).toEqual(['X']);
    expect(take.questions[2]?.choices).toEqual([]);
    expect(take.maxAttempts).toBe(2);
  });
});

describe('mapSubmissions', () => {
  it('maps submissions with nullable score/feedback', () => {
    const subs = mapSubmissions({
      data: [{ id: 's1', assessmentId: 'a1', attemptNumber: 1, status: 'submitted' }],
    });
    expect(subs[0]).toMatchObject({ id: 's1', status: 'submitted', score: null, feedback: null });
  });
});

const take = (closed: boolean): TakeView => ({
  id: 'a1',
  courseId: 'c1',
  title: 'Q',
  dueAt: null,
  timeLimitMinutes: null,
  maxAttempts: 1,
  closed,
  questions: [
    { id: 'q1', position: 0, type: 'mcq', prompt: 'p', choices: ['A'], points: 1 },
    { id: 'q2', position: 1, type: 'numeric', prompt: 'n', choices: [], points: 1 },
  ],
});

describe('answer model', () => {
  it('answeredCount counts non-empty answers', () => {
    const answers: AnswerMap = { q1: ['A'], q2: [] };
    expect(answeredCount(take(false), answers)).toBe(1);
  });

  it('canSubmit requires open + at least one answer', () => {
    expect(canSubmit(take(false), { q1: ['A'] })).toBe(true);
    expect(canSubmit(take(false), {})).toBe(false);
  });

  it('buildSubmissionAnswers includes only answered, known questions', () => {
    const answers: AnswerMap = { q1: ['A'], q2: [], qZZ: ['stray'] };
    expect(buildSubmissionAnswers(take(false), answers)).toEqual([
      { questionId: 'q1', response: ['A'] },
    ]);
  });
});
