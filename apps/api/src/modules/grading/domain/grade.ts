import type { QuestionData } from '../../assessments/domain/question';
import { isHumanGraded } from '../../assessments/domain/question';
import type { AnswerEntry } from '../../submissions/domain/submission';
import { autoScore } from './score-question';

export interface GradeResult {
  score: number;
  maxScore: number;
}

/**
 * Auto-grade objective questions (FR: auto where possible). Returns earned + max points. Pure.
 *
 * 044: delegates to per-kind PARTIAL-CREDIT scoring (`autoScore`) instead of all-or-nothing, honoring the
 * per-question weight and the per-assessment negative-marking opt-in. Human-graded kinds are excluded from
 * both earned and max (they are scored via the rubric/manual path).
 */
export const gradeAnswers = (
  questions: readonly QuestionData[],
  answers: readonly AnswerEntry[],
  opts: { negativeMarking?: boolean } = {},
): GradeResult =>
  autoScore(
    questions,
    answers.map((a) => ({ questionId: a.questionId, response: a.response })),
    opts,
  );

/**
 * Total available (auto-gradable) points for an assessment, honoring per-question weight (used as the
 * default maxScore for manual grades). Human-graded kinds are excluded — their max comes from a rubric.
 */
export const totalPoints = (questions: readonly QuestionData[]): number =>
  questions.reduce((sum, q) => (isHumanGraded(q.type) ? sum : sum + q.points * q.weight), 0);
