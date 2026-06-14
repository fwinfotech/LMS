import type { QuestionData } from '../../assessments/domain/question';
import type { AnswerEntry } from '../../submissions/domain/submission';

export interface GradeResult {
  score: number;
  maxScore: number;
}

const sameSet = (a: number[], b: number[]): boolean =>
  a.length === b.length && a.every((x) => b.includes(x));

/** Auto-grade objective questions (FR: auto where possible). Returns earned + max points. Pure. */
export const gradeAnswers = (
  questions: readonly QuestionData[],
  answers: readonly AnswerEntry[],
): GradeResult => {
  const byId = new Map(answers.map((a) => [a.questionId, a.response]));
  let score = 0;
  let maxScore = 0;
  for (const q of questions) {
    maxScore += q.points;
    const resp = byId.get(q.id) ?? [];
    let correct = false;
    if (q.type === 'mcq_single' || q.type === 'mcq_multi' || q.type === 'true_false') {
      const given = resp.filter((x): x is number => typeof x === 'number').sort((a, b) => a - b);
      const key = q.correctAnswers
        .filter((x): x is number => typeof x === 'number')
        .sort((a, b) => a - b);
      correct = sameSet(given, key);
    } else {
      const given = (typeof resp[0] === 'string' ? resp[0] : '').trim().toLowerCase();
      correct = q.correctAnswers.some(
        (c) => typeof c === 'string' && c.trim().toLowerCase() === given,
      );
    }
    if (correct) score += q.points;
  }
  return { score, maxScore };
};

/** Total available points for an assessment (used as maxScore for manual grades). */
export const totalPoints = (questions: readonly QuestionData[]): number =>
  questions.reduce((sum, q) => sum + q.points, 0);
