import type { MatchPair, NumericKey, QuestionData } from '../../assessments/domain/question';
import { isHumanGraded } from '../../assessments/domain/question';

/**
 * 044 per-kind partial-credit scoring (FR-011), replacing 019's all-or-nothing branch.
 *
 * Returns earned points for a single question, or `null` for human-graded kinds (long_text/file_upload),
 * which never auto-score and are routed to rubric/manual grading.
 *
 * Internals use integer FIXED-POINT (points × 100) so proportional kinds (multi-select / matching /
 * multi-blank) never drift across an idempotent re-grade (FR-016 / SC-007). The fixed-point earned amount
 * is divided back to points at the boundary and rounded to the nearest cent of a point.
 *
 * Per-kind rules:
 * - mcq_single / true_false / short_text : full-or-zero (unchanged from 019).
 * - mcq_multi   : (correctSelected − incorrectSelected) ÷ totalCorrect, floored at 0 — unless
 *                 `negativeMarking`, in which case the raw (possibly negative) fraction applies, bounded
 *                 at −points (FR-011 opt-in).
 * - matching    : correctPairs ÷ totalPairs.
 * - fill_blank  : correctBlanks ÷ totalBlanks.
 * - numeric     : full-or-zero within tolerance / range.
 */

const SCALE = 100;

export interface ScoreOptions {
  negativeMarking?: boolean;
}

const norm = (s: unknown): string => (typeof s === 'string' ? s.trim().toLowerCase() : '');

const numbersOf = (xs: readonly unknown[]): number[] =>
  xs.filter((x): x is number => typeof x === 'number');

/** Earned points (fixed-point ×100) for one question, or `null` if human-graded. */
const scoreCents = (
  question: QuestionData,
  response: readonly unknown[],
  opts: ScoreOptions,
): number | null => {
  if (isHumanGraded(question.type)) return null;
  const maxCents = question.points * SCALE;

  switch (question.type) {
    case 'mcq_single':
    case 'true_false': {
      const given = numbersOf(response).sort((a, b) => a - b);
      const key = numbersOf(question.correctAnswers).sort((a, b) => a - b);
      const same = given.length === key.length && given.every((x, i) => x === key[i]);
      return same ? maxCents : 0;
    }
    case 'short_text': {
      const given = norm(response[0]);
      const ok = question.correctAnswers.some((c) => norm(c) === given && given.length > 0);
      return ok ? maxCents : 0;
    }
    case 'mcq_multi': {
      const key = new Set(numbersOf(question.correctAnswers));
      const totalCorrect = key.size;
      if (totalCorrect === 0) return 0;
      const given = new Set(numbersOf(response));
      let correctSelected = 0;
      let incorrectSelected = 0;
      for (const g of given) {
        if (key.has(g)) correctSelected += 1;
        else incorrectSelected += 1;
      }
      // fraction in [-?, 1] as fixed-point: (correct − incorrect)/totalCorrect
      const rawCents = Math.round(
        ((correctSelected - incorrectSelected) / totalCorrect) * maxCents,
      );
      if (opts.negativeMarking) return Math.max(-maxCents, rawCents);
      return Math.max(0, rawCents);
    }
    case 'matching': {
      const key = question.correctAnswers as MatchPair[];
      const totalPairs = key.length;
      if (totalPairs === 0) return 0;
      const given = (Array.isArray(response) ? response : []) as Partial<MatchPair>[];
      const givenMap = new Map<string, string>();
      for (const p of given) {
        if (p && typeof p.left === 'string' && typeof p.right === 'string') {
          givenMap.set(norm(p.left), norm(p.right));
        }
      }
      let correctPairs = 0;
      for (const k of key) if (givenMap.get(norm(k.left)) === norm(k.right)) correctPairs += 1;
      return Math.round((correctPairs / totalPairs) * maxCents);
    }
    case 'fill_blank': {
      const blanks = question.correctAnswers as unknown[][];
      const totalBlanks = blanks.length;
      if (totalBlanks === 0) return 0;
      let correctBlanks = 0;
      for (let i = 0; i < totalBlanks; i += 1) {
        const accepted = (blanks[i] ?? []).map(norm);
        const given = norm(response[i]);
        if (given.length > 0 && accepted.includes(given)) correctBlanks += 1;
      }
      return Math.round((correctBlanks / totalBlanks) * maxCents);
    }
    case 'numeric': {
      const key = question.correctAnswers[0] as NumericKey | undefined;
      const raw = response[0];
      const value =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim().length > 0
            ? Number(raw)
            : Number.NaN;
      if (!key || !Number.isFinite(value)) return 0;
      const inRange =
        'expected' in key
          ? Math.abs(value - key.expected) <= key.tolerance
          : value >= key.min && value <= key.max;
      return inRange ? maxCents : 0;
    }
    default:
      return 0;
  }
};

/** Earned points (real number) for one question, or `null` if human-graded. */
export const scoreQuestion = (
  question: QuestionData,
  response: readonly unknown[],
  opts: ScoreOptions = {},
): number | null => {
  const cents = scoreCents(question, response, opts);
  return cents === null ? null : cents / SCALE;
};

export interface AutoGradeResult {
  score: number;
  maxScore: number;
}

/**
 * 044 auto-grade across an assessment's questions with per-question WEIGHT (FR-014). Each question's earned
 * and max points are multiplied by its weight; human-graded kinds are skipped from BOTH earned and max
 * (they are scored by the rubric/manual path). Pure + deterministic via integer fixed-point.
 */
export const autoScore = (
  questions: readonly QuestionData[],
  answers: ReadonlyArray<{ questionId: string; response: readonly unknown[] }>,
  opts: ScoreOptions = {},
): AutoGradeResult => {
  const byId = new Map(answers.map((a) => [a.questionId, a.response]));
  let scoreCentsTotal = 0;
  let maxCentsTotal = 0;
  for (const q of questions) {
    if (isHumanGraded(q.type)) continue; // human-graded: excluded from auto score + max
    const weight = q.weight;
    const earned = scoreCents(q, byId.get(q.id) ?? [], opts);
    if (earned === null) continue;
    scoreCentsTotal += earned * weight;
    maxCentsTotal += q.points * SCALE * weight;
  }
  return { score: scoreCentsTotal / SCALE, maxScore: maxCentsTotal / SCALE };
};
