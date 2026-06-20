/**
 * Multi-hop roll-up view selectors (046) for the mobile read surfaces. These are the SAME
 * framework-agnostic selectors the web app uses (shared via @novaflow/view-blocks) — re-exported here
 * so the mobile import path is stable and neither platform re-implements the view-model math.
 */
export {
  buildBurndown,
  buildCapacity,
  buildGoalProgress,
  type BurndownPoint,
  type BurndownView,
  type CapacityRow,
  type CapacitySort,
  type CapacityView,
  type GoalProgressInput,
  type GoalProgressView,
  type SprintBurndownInput,
  type SprintForecastInput,
  type WorkloadRowInput,
} from '@novaflow/view-blocks';
