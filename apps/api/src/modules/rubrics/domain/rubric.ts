import { ValidationFailedError } from '@repo/shared-kernel';

/**
 * A reusable rubric grid (044, FR-012): criteria × ordered levels. Each level carries points; each
 * criterion carries a weight (FR-014). Pure value types + a validator; persistence lives in infra.
 */

export interface RubricLevelData {
  id: string;
  position: number;
  label: string;
  points: number;
}

export interface RubricCriterionData {
  id: string;
  position: number;
  label: string;
  weight: number;
  levels: RubricLevelData[];
}

export interface RubricData {
  id: string;
  tenantId: string;
  authorId: string;
  name: string;
  criteria: RubricCriterionData[];
}

export interface RubricLevelInput {
  label: string;
  points?: number;
}
export interface RubricCriterionInput {
  label: string;
  weight?: number;
  levels: RubricLevelInput[];
}
export interface RubricGridInput {
  name: string;
  criteria: RubricCriterionInput[];
}

const fail = (msg: string, field = 'rubric'): never => {
  throw new ValidationFailedError(msg, [{ field, message: msg }]);
};

const labelOf = (raw: string, what: string): string => {
  const v = (raw ?? '').trim();
  if (v.length < 1 || v.length > 500) fail(`${what} label must be 1–500 characters`);
  return v;
};

/**
 * Validate + normalize a rubric grid (FR-012). A rubric needs ≥ 1 criterion; each criterion needs ≥ 1
 * level with non-negative points and a non-negative weight. Returns ordered, id-less content for the
 * service to stamp with generated ids.
 */
export const validateRubricGrid = (
  input: RubricGridInput,
): {
  name: string;
  criteria: Array<{
    label: string;
    weight: number;
    position: number;
    levels: Array<{ label: string; points: number; position: number }>;
  }>;
} => {
  const name = (input.name ?? '').trim();
  if (name.length < 1 || name.length > 200) fail('Rubric name must be 1–200 characters', 'name');
  if (!Array.isArray(input.criteria) || input.criteria.length < 1) {
    fail('A rubric needs at least one criterion', 'criteria');
  }
  const criteria = input.criteria.map((c, ci) => {
    const weight = c.weight ?? 1;
    if (!Number.isInteger(weight) || weight < 0)
      fail('criterion weight must be a non-negative integer');
    if (!Array.isArray(c.levels) || c.levels.length < 1) {
      fail('Each criterion needs at least one performance level', 'levels');
    }
    const levels = c.levels.map((l, li) => {
      const points = l.points ?? 0;
      if (!Number.isInteger(points) || points < 0 || points > 1000) {
        fail('level points must be 0..1000');
      }
      return { label: labelOf(l.label, 'level'), points, position: li };
    });
    return { label: labelOf(c.label, 'criterion'), weight, position: ci, levels };
  });
  return { name, criteria };
};
