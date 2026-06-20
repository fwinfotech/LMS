import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { validateQuestion } from '../../assessments/domain/question';

describe('044 validateQuestion — new kinds', () => {
  it('accepts numeric with expected + tolerance', () => {
    const c = validateQuestion({
      type: 'numeric',
      prompt: 'Value?',
      correctAnswers: [{ expected: 9.8, tolerance: 0.1 }],
      points: 5,
    });
    expect(c.type).toBe('numeric');
    expect(c.correctAnswers[0]).toEqual({ expected: 9.8, tolerance: 0.1 });
  });

  it('accepts numeric with a range', () => {
    const c = validateQuestion({
      type: 'numeric',
      prompt: 'Range?',
      correctAnswers: [{ min: 1, max: 10 }],
    });
    expect(c.correctAnswers[0]).toEqual({ min: 1, max: 10 });
  });

  it('rejects numeric without an expected value + tolerance/range', () => {
    expect(() => validateQuestion({ type: 'numeric', prompt: 'x', correctAnswers: [{}] })).toThrow(
      ValidationFailedError,
    );
    expect(() => validateQuestion({ type: 'numeric', prompt: 'x' })).toThrow(ValidationFailedError);
  });

  it('accepts matching with paired keys', () => {
    const c = validateQuestion({
      type: 'matching',
      prompt: 'Match',
      options: [
        { left: 'A', right: '1' },
        { left: 'B', right: '2' },
      ],
    });
    expect(c.options).toHaveLength(2);
    expect(c.correctAnswers).toHaveLength(2);
  });

  it('rejects matching without paired keys', () => {
    expect(() => validateQuestion({ type: 'matching', prompt: 'x', options: [] })).toThrow(
      ValidationFailedError,
    );
    expect(() =>
      validateQuestion({ type: 'matching', prompt: 'x', options: [{ left: 'A' }] }),
    ).toThrow(ValidationFailedError);
  });

  it('accepts fill_blank with per-blank accepted answers', () => {
    const c = validateQuestion({
      type: 'fill_blank',
      prompt: 'The ___ sat on the ___',
      correctAnswers: [['cat'], ['mat', 'rug']],
    });
    expect(c.correctAnswers).toHaveLength(2);
  });

  it('rejects fill_blank without per-blank accepted answers', () => {
    expect(() => validateQuestion({ type: 'fill_blank', prompt: 'x', correctAnswers: [] })).toThrow(
      ValidationFailedError,
    );
    expect(() =>
      validateQuestion({ type: 'fill_blank', prompt: 'x', correctAnswers: [[]] }),
    ).toThrow(ValidationFailedError);
  });

  it('long_text and file_upload carry no key', () => {
    const lt = validateQuestion({ type: 'long_text', prompt: 'Essay' });
    expect(lt.correctAnswers).toEqual([]);
    const fu = validateQuestion({ type: 'file_upload', prompt: 'Upload' });
    expect(fu.correctAnswers).toEqual([]);
  });

  it('still accepts the legacy four kinds', () => {
    expect(
      validateQuestion({
        type: 'mcq_single',
        prompt: 'q',
        options: ['a', 'b'],
        correctAnswers: [0],
      }).type,
    ).toBe('mcq_single');
    expect(validateQuestion({ type: 'short_text', prompt: 'q', correctAnswers: ['x'] }).type).toBe(
      'short_text',
    );
  });
});
