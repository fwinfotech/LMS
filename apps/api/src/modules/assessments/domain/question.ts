import { ValidationFailedError } from '@repo/shared-kernel';

/**
 * 044 widens the 017 catalog. The original four objective kinds are unchanged; five new kinds are added:
 * - long_text   : free-form prose, human-graded (no key, no auto-score)
 * - numeric     : an expected value + tolerance (or [min,max] range); full-or-zero within tolerance
 * - matching    : left items → correct right matches; per-pair partial credit
 * - fill_blank  : one or more blanks, each with accepted answers; per-blank partial credit
 * - file_upload : an uploaded artifact, human-graded (no key, no auto-score)
 */
export const QUESTION_TYPES = [
  'mcq_single',
  'mcq_multi',
  'true_false',
  'short_text',
  'long_text',
  'numeric',
  'matching',
  'fill_blank',
  'file_upload',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const isQuestionType = (v: string): v is QuestionType =>
  (QUESTION_TYPES as readonly string[]).includes(v);

/** Kinds with no answer key — captured for human/rubric grading, never auto-scored (FR-009). */
export const HUMAN_GRADED_TYPES: ReadonlySet<QuestionType> = new Set<QuestionType>([
  'long_text',
  'file_upload',
]);
export const isHumanGraded = (t: QuestionType): boolean => HUMAN_GRADED_TYPES.has(t);

/**
 * `options` / `correctAnswers` are kind-specific JSON. For the legacy kinds they stay arrays of
 * indices/strings. For the new kinds:
 * - numeric:   correctAnswers = [{ expected, tolerance }] OR [{ min, max }]
 * - matching:  options = [{ left, right }...] (author key); learner response = [{ left, right }...]
 *              correctAnswers mirrors the option pairs (kept for grading symmetry).
 * - fill_blank: correctAnswers = [ [accepted...], [accepted...] ] — one array of accepted strings per blank.
 */
export type NumericKey = { expected: number; tolerance: number } | { min: number; max: number };
export interface MatchPair {
  left: string;
  right: string;
}

export interface QuestionData {
  id: string;
  position: number;
  type: QuestionType;
  prompt: string;
  options: unknown[];
  correctAnswers: unknown[];
  points: number;
  /** 044: per-question weight in the overall result (FR-014); default 1. */
  weight: number;
  /** 044: provenance of a bank snapshot — null for hand-authored questions. */
  bankItemId: string | null;
  bankVersionId: string | null;
}

export interface QuestionInput {
  type: string;
  prompt: string;
  options?: unknown[];
  correctAnswers?: unknown[];
  points?: number;
  weight?: number;
  bankItemId?: string | null;
  bankVersionId?: string | null;
}

/** The validated, normalized content of a question (no id/position/weight/provenance). */
export type QuestionContent = Pick<
  QuestionData,
  'type' | 'prompt' | 'options' | 'correctAnswers' | 'points'
>;

const fail = (msg: string): never => {
  throw new ValidationFailedError(msg, [{ field: 'question', message: msg }]);
};

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate a question by type (044: extends 017 with five new kinds). Returns the normalized content. */
export const validateQuestion = (input: QuestionInput): QuestionContent => {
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
  const asStringOptions = (): string[] => {
    if (options.some((o) => typeof o !== 'string')) fail('options must be strings');
    return options as string[];
  };

  switch (input.type) {
    case 'mcq_single':
    case 'mcq_multi': {
      const opts = asStringOptions();
      if (opts.length < 2) fail('A choice question needs at least 2 options');
      const idx = asIndices();
      if (input.type === 'mcq_single' && idx.length !== 1)
        fail('mcq_single needs exactly one answer');
      if (input.type === 'mcq_multi' && idx.length < 1) fail('mcq_multi needs at least one answer');
      return { type: input.type, prompt, options: opts, correctAnswers: idx, points };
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
    case 'numeric': {
      const key = correct[0] as Record<string, unknown> | undefined;
      if (!key || typeof key !== 'object')
        fail('numeric needs an expected value + tolerance or range');
      const k = key as Record<string, unknown>;
      const hasTolerance = isFiniteNumber(k.expected) && isFiniteNumber(k.tolerance);
      const hasRange = isFiniteNumber(k.min) && isFiniteNumber(k.max);
      if (!hasTolerance && !hasRange) {
        fail('numeric needs { expected, tolerance } or { min, max }');
      }
      if (hasTolerance && (k.tolerance as number) < 0) fail('numeric tolerance must be ≥ 0');
      if (hasRange && (k.max as number) < (k.min as number))
        fail('numeric range max must be ≥ min');
      const normalized: NumericKey = hasTolerance
        ? { expected: k.expected as number, tolerance: k.tolerance as number }
        : { min: k.min as number, max: k.max as number };
      return { type: 'numeric', prompt, options: [], correctAnswers: [normalized], points };
    }
    case 'matching': {
      const pairs = options.filter(
        (p): p is MatchPair =>
          !!p &&
          typeof p === 'object' &&
          typeof (p as MatchPair).left === 'string' &&
          typeof (p as MatchPair).right === 'string' &&
          (p as MatchPair).left.trim().length > 0 &&
          (p as MatchPair).right.trim().length > 0,
      );
      if (pairs.length < 1 || pairs.length !== options.length) {
        fail('matching needs ≥ 1 paired { left, right } keys');
      }
      // correctAnswers mirrors the author pairs (the key); options carries them for the take-time prompt.
      return { type: 'matching', prompt, options: pairs, correctAnswers: pairs, points };
    }
    case 'fill_blank': {
      const blanks = correct.map((b) =>
        Array.isArray(b)
          ? b.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [],
      );
      if (blanks.length < 1 || blanks.some((b) => b.length < 1)) {
        fail('fill_blank needs ≥ 1 blank, each with ≥ 1 accepted answer');
      }
      return { type: 'fill_blank', prompt, options: [], correctAnswers: blanks, points };
    }
    case 'long_text':
    case 'file_upload': {
      // Human-graded: no answer key. options/correctAnswers are empty.
      return { type: input.type, prompt, options: [], correctAnswers: [], points };
    }
  }
};
