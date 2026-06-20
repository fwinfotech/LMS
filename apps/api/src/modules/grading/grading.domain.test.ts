import { describe, expect, it } from 'vitest';

import type { QuestionData } from '../assessments/domain/question';
import { gradeAnswers, totalPoints } from './domain/grade';

const q = (
  id: string,
  type: QuestionData['type'],
  correctAnswers: (number | string)[],
  points = 1,
): QuestionData => ({
  id,
  position: 0,
  type,
  prompt: 'Q',
  options: type === 'mcq_single' || type === 'mcq_multi' ? ['a', 'b', 'c'] : [],
  correctAnswers,
  points,
  weight: 1,
  bankItemId: null,
  bankVersionId: null,
});

describe('gradeAnswers (auto-grading)', () => {
  it('scores objective questions and sums points', () => {
    const questions = [
      q('1', 'mcq_single', [1], 2),
      q('2', 'mcq_multi', [0, 2], 3),
      q('3', 'true_false', [1], 1),
      q('4', 'short_text', ['Paris'], 4),
    ];
    const answers = [
      { questionId: '1', response: [1] }, // +2
      { questionId: '2', response: [2, 0] }, // order-insensitive +3
      { questionId: '3', response: [0] }, // wrong +0
      { questionId: '4', response: ['  paris '] }, // case/trim-insensitive +4
    ];
    expect(gradeAnswers(questions, answers)).toEqual({ score: 9, maxScore: 10 });
    expect(totalPoints(questions)).toBe(10);
  });

  it('treats a missing answer as incorrect', () => {
    expect(gradeAnswers([q('1', 'true_false', [1], 5)], [])).toEqual({ score: 0, maxScore: 5 });
  });
});
