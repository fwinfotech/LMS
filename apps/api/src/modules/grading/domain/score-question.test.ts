import { describe, expect, it } from 'vitest';

import type { QuestionData } from '../../assessments/domain/question';
import { autoScore, scoreQuestion } from './score-question';

const q = (over: Partial<QuestionData>): QuestionData => ({
  id: 'q1',
  position: 0,
  type: 'mcq_single',
  prompt: 'p',
  options: [],
  correctAnswers: [],
  points: 10,
  weight: 1,
  bankItemId: null,
  bankVersionId: null,
  ...over,
});

describe('044 scoreQuestion — per-kind partial credit', () => {
  it('mcq_single / true_false / short_text are full-or-zero', () => {
    const single = q({ type: 'mcq_single', options: ['a', 'b'], correctAnswers: [1] });
    expect(scoreQuestion(single, [1])).toBe(10);
    expect(scoreQuestion(single, [0])).toBe(0);

    const tf = q({ type: 'true_false', correctAnswers: [1] });
    expect(scoreQuestion(tf, [1])).toBe(10);
    expect(scoreQuestion(tf, [0])).toBe(0);

    const st = q({ type: 'short_text', correctAnswers: ['Paris', 'paris'] });
    expect(scoreQuestion(st, ['  PARIS '])).toBe(10);
    expect(scoreQuestion(st, ['London'])).toBe(0);
  });

  it('mcq_multi earns (correct − incorrect) / totalCorrect, floored at 0 by default', () => {
    // key = {0,1,2}; total correct 3
    const m = q({
      type: 'mcq_multi',
      options: ['a', 'b', 'c', 'd'],
      correctAnswers: [0, 1, 2],
      points: 9,
    });
    expect(scoreQuestion(m, [0, 1, 2])).toBe(9); // all correct
    expect(scoreQuestion(m, [0, 1])).toBe(6); // 2/3
    expect(scoreQuestion(m, [0, 1, 3])).toBe(3); // (2-1)/3 -> 1/3 of 9
    expect(scoreQuestion(m, [3])).toBe(0); // (0-1)/3 floored at 0
  });

  it('negative marking opt-in allows a negative, bounded at -points', () => {
    const m = q({ type: 'mcq_multi', options: ['a', 'b', 'c'], correctAnswers: [0], points: 6 });
    // one correct in key; choose 2 wrong -> (0-2)/1 = -2 -> -12 but bounded at -points (-6)
    expect(scoreQuestion(m, [1, 2], { negativeMarking: true })).toBe(-6);
    // without opt-in floored at 0
    expect(scoreQuestion(m, [1, 2])).toBe(0);
  });

  it('matching earns correctPairs / totalPairs', () => {
    const pairs = [
      { left: 'A', right: '1' },
      { left: 'B', right: '2' },
      { left: 'C', right: '3' },
    ];
    const m = q({ type: 'matching', options: pairs, correctAnswers: pairs, points: 12 });
    expect(
      scoreQuestion(m, [
        { left: 'A', right: '1' },
        { left: 'B', right: '2' },
        { left: 'C', right: '3' },
      ]),
    ).toBe(12);
    expect(
      scoreQuestion(m, [
        { left: 'A', right: '1' },
        { left: 'B', right: '9' },
        { left: 'C', right: '3' },
      ]),
    ).toBe(8); // 2/3 of 12
  });

  it('fill_blank earns correctBlanks / totalBlanks (each blank independent)', () => {
    const fb = q({
      type: 'fill_blank',
      correctAnswers: [['cat', 'feline'], ['dog']],
      points: 10,
    });
    expect(scoreQuestion(fb, ['Feline', 'dog'])).toBe(10);
    expect(scoreQuestion(fb, ['cat', 'wolf'])).toBe(5); // 1/2
    expect(scoreQuestion(fb, ['x', 'y'])).toBe(0);
  });

  it('numeric is full-or-zero within tolerance or range', () => {
    const tol = q({
      type: 'numeric',
      correctAnswers: [{ expected: 100, tolerance: 5 }],
      points: 8,
    });
    expect(scoreQuestion(tol, [103])).toBe(8);
    expect(scoreQuestion(tol, [95])).toBe(8);
    expect(scoreQuestion(tol, [94])).toBe(0);
    expect(scoreQuestion(tol, ['100'])).toBe(8); // string coercion

    const range = q({ type: 'numeric', correctAnswers: [{ min: 10, max: 20 }], points: 4 });
    expect(scoreQuestion(range, [15])).toBe(4);
    expect(scoreQuestion(range, [21])).toBe(0);
  });

  it('long_text and file_upload are human-graded -> null', () => {
    expect(scoreQuestion(q({ type: 'long_text' }), ['essay'])).toBeNull();
    expect(scoreQuestion(q({ type: 'file_upload' }), [])).toBeNull();
  });

  it('fixed-point determinism: a partial multi-select re-scores to the exact same value', () => {
    const m = q({
      type: 'mcq_multi',
      options: ['a', 'b', 'c'],
      correctAnswers: [0, 1, 2],
      points: 7,
    });
    const first = scoreQuestion(m, [0, 1]);
    const second = scoreQuestion(m, [0, 1]);
    expect(first).toBe(second);
  });
});

describe('044 autoScore — weighting + human-graded exclusion', () => {
  it('weights each question and excludes human-graded kinds from score and max', () => {
    const questions: QuestionData[] = [
      q({
        id: 'a',
        type: 'mcq_single',
        options: ['x', 'y'],
        correctAnswers: [0],
        points: 5,
        weight: 2,
      }),
      q({ id: 'b', type: 'long_text', points: 10, weight: 3 }), // human-graded -> excluded
    ];
    const r = autoScore(questions, [
      { questionId: 'a', response: [0] },
      { questionId: 'b', response: ['essay'] },
    ]);
    expect(r.score).toBe(10); // 5 * weight 2
    expect(r.maxScore).toBe(10); // only the auto-gradable question's weighted max
  });
});
