/**
 * Critical-path schedule view selector (047) for the mobile read surface. This is the SAME
 * framework-agnostic selector the web app uses (shared via @novaflow/view-blocks) — re-exported here
 * so the mobile import path is stable and neither platform re-implements the view-model math
 * (Principle X).
 */
export {
  buildScheduleView,
  type ScheduledTaskInput,
  type ScheduleFilter,
  type ScheduleResultInput,
  type ScheduleRow,
  type ScheduleSort,
  type ScheduleView,
  type ScheduleViewOptions,
  type SlipRisk,
} from '@novaflow/view-blocks';
