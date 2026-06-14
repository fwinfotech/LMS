import { ValidationFailedError } from '@repo/shared-kernel';

export const QUESTION_TYPES = ['mcq_single', 'mcq_multi', 'true_false', 'short_text'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const isQuestionType = (v: string): v is QuestionType =>
  (QUESTION_TYPES as readonly string[]).includes(v);

export interface QuestionData {
  id: string;
  position: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswers: (number | string)[];
  points: number;
}

export interface QuestionInput {
  type: string;
  prompt: string;
  options?: string[];
  correctAnswers?: (number | string)[];
  points?: number;
}

const fail = (msg: string): never => {
  throw new ValidationFailedError(msg, [{ field: 'question', message: msg }]);
};

/** Validate a question by type (FR: multiple question types + attempt rules). */
export const validateQuestion = (input: QuestionInput): Omit<QuestionData, 'id' | 'position'> => {
  if (!isQuestionType(input.type)) return fail(`Unknown question type "${input.type}"`);
  const prompt = input.prompt.trim();
  if (prompt.length < 1 || prompt.length > 2000) fail('Question prompt must be 1–2000 characters');
  const points = input.points ?? 1;
  if (!Number.isInteger(points) || points < 0 || points > 1000) fail('points must be 0..1000');
  const options = input.options ?? [];
  const correct = input.correctAnswers ?? [];

  const asIndices = (): number[] => {
    const idx = correct.map((c) => (typeof c === 'number' ? c : Number.NaN));
    if (idx.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length)) {
      fail('correctAnswers must be valid option indices');
    }
    return idx;
  };

  switch (input.type) {
    case 'mcq_single':
    case 'mcq_multi': {
      if (options.length < 2) fail('A choice question needs at least 2 options');
      const idx = asIndices();
      if (input.type === 'mcq_single' && idx.length !== 1)
        fail('mcq_single needs exactly one answer');
      if (input.type === 'mcq_multi' && idx.length < 1) fail('mcq_multi needs at least one answer');
      return { type: input.type, prompt, options, correctAnswers: idx, points };
    }
    case 'true_false': {
      if (correct.length !== 1 || (correct[0] !== 0 && correct[0] !== 1)) {
        fail('true_false answer must be 0 (false) or 1 (true)');
      }
      return {
        type: 'true_false',
        prompt,
        options: [],
        correctAnswers: [correct[0] as number],
        points,
      };
    }
    case 'short_text': {
      const answers = correct.filter(
        (c): c is string => typeof c === 'string' && c.trim().length > 0,
      );
      if (answers.length < 1) fail('short_text needs at least one acceptable answer');
      return { type: 'short_text', prompt, options: [], correctAnswers: answers, points };
    }
  }
};
