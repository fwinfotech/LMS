import { RubricIncompleteError, RubricLevelMismatchError } from './errors';
import type { RubricData } from './rubric';

/**
 * 044 weighted rubric scoring (FR-013/FR-014). Each criterion contributes `weight × chosenLevel.points`;
 * `maxScore` is `Σ weight × max(level.points)`. Pure + deterministic (integer arithmetic) so an idempotent
 * re-grade with the same selections yields exactly the same value (FR-016 / SC-007 / INV-7).
 */

export interface CriterionSelection {
  criterionId: string;
  levelId: string;
}

export interface RubricScore {
  score: number;
  maxScore: number;
}

/**
 * Validate a rubric grade is complete + consistent (FR-013, INV-6): exactly one selection per criterion,
 * no extra criteria, and each chosen level belongs to its criterion. Throws RubricIncompleteError (409) or
 * RubricLevelMismatchError (422). Pure.
 */
export const assertCompleteSelections = (
  rubric: RubricData,
  selections: readonly CriterionSelection[],
): void => {
  const byCriterion = new Map<string, string>();
  for (const s of selections) {
    if (byCriterion.has(s.criterionId)) throw new RubricIncompleteError(); // duplicate criterion
    byCriterion.set(s.criterionId, s.levelId);
  }
  if (byCriterion.size !== rubric.criteria.length) throw new RubricIncompleteError();
  for (const c of rubric.criteria) {
    const levelId = byCriterion.get(c.id);
    if (levelId === undefined) throw new RubricIncompleteError();
    if (!c.levels.some((l) => l.id === levelId)) throw new RubricLevelMismatchError();
  }
};

export const scoreRubric = (
  rubric: RubricData,
  selections: readonly CriterionSelection[],
): RubricScore => {
  const chosen = new Map(selections.map((s) => [s.criterionId, s.levelId]));
  let score = 0;
  let maxScore = 0;
  for (const c of rubric.criteria) {
    const maxLevelPoints = c.levels.reduce((m, l) => Math.max(m, l.points), 0);
    maxScore += c.weight * maxLevelPoints;
    const levelId = chosen.get(c.id);
    if (levelId !== undefined) {
      const level = c.levels.find((l) => l.id === levelId);
      if (level) score += c.weight * level.points;
    }
  }
  return { score, maxScore };
};
