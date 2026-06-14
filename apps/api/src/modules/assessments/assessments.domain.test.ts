import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { Assessment, AssessmentNotPublishableError } from './domain/assessment';
import { validateQuestion } from './domain/question';

const now = new Date('2026-06-14T00:00:00Z');
const draft = () =>
  Assessment.create({ id: 'a1', tenantId: 't1', courseId: 'c1', title: 'Quiz', occurredAt: now });

describe('validateQuestion', () => {
  it('validates each type and rejects bad shapes', () => {
    expect(
      validateQuestion({
        type: 'mcq_single',
        prompt: 'Q',
        options: ['a', 'b'],
        correctAnswers: [1],
      }).correctAnswers,
    ).toEqual([1]);
    expect(() =>
      validateQuestion({
        type: 'mcq_single',
        prompt: 'Q',
        options: ['a', 'b'],
        correctAnswers: [0, 1],
      }),
    ).toThrow(ValidationFailedError);
    expect(() =>
      validateQuestion({
        type: 'mcq_single',
        prompt: 'Q',
        options: ['a', 'b'],
        correctAnswers: [5],
      }),
    ).toThrow(ValidationFailedError);
    expect(
      validateQuestion({ type: 'true_false', prompt: 'Q', correctAnswers: [1] }).correctAnswers,
    ).toEqual([1]);
    expect(() =>
      validateQuestion({ type: 'true_false', prompt: 'Q', correctAnswers: [2] }),
    ).toThrow(ValidationFailedError);
    expect(
      validateQuestion({ type: 'short_text', prompt: 'Q', correctAnswers: ['answer'] })
        .correctAnswers,
    ).toEqual(['answer']);
    expect(() => validateQuestion({ type: 'mystery', prompt: 'Q' })).toThrow(ValidationFailedError);
  });
});

describe('Assessment aggregate (Art. II)', () => {
  it('refuses to publish without questions', () => {
    const a = draft();
    expect(() => a.publish(now)).toThrow(AssessmentNotPublishableError);
    expect(a.published).toBe(false);
  });
  it('publishes with questions and blocks question edits once published', () => {
    const a = draft();
    a.setQuestions([
      { id: 'q1', input: { type: 'true_false', prompt: 'Sky is blue?', correctAnswers: [1] } },
    ]);
    a.publish(now);
    expect(a.published).toBe(true);
    expect(() => a.setQuestions([])).toThrow(ValidationFailedError);
  });
});
