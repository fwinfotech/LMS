/**
 * Goal-progress view selector (046 US2). Turns the derived `GoalProgress` read DTO into a thin view
 * model for a progress bar + an explainability summary. Pure and framework-agnostic — reused by web
 * and mobile so neither re-implements the formatting (Principle X).
 */

/** Mirrors the api-client `GoalProgress` DTO (kept local so view-blocks stays dependency-free). */
export interface GoalProgressInput {
  goalId: string;
  fraction: number;
  completeCount: number;
  totalCount: number;
  contributingNodeIds: string[];
}

export interface GoalProgressView {
  goalId: string;
  /** 0..100, rounded to a whole percent for display. */
  percent: number;
  /** "2 / 4 done" style label. */
  label: string;
  completeCount: number;
  totalCount: number;
  /** True when the goal has no leaf descendants (renders an empty/own-status state). */
  empty: boolean;
  contributingNodeIds: string[];
}

export function buildGoalProgress(input: GoalProgressInput): GoalProgressView {
  const clamped = Math.max(0, Math.min(1, input.fraction));
  return {
    goalId: input.goalId,
    percent: Math.round(clamped * 100),
    label: `${input.completeCount} / ${input.totalCount} done`,
    completeCount: input.completeCount,
    totalCount: input.totalCount,
    empty: input.totalCount === 0,
    contributingNodeIds: input.contributingNodeIds,
  };
}
