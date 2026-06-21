/**
 * 054 (FR-024, Constitution X): the read-only mobile productivity surface. It re-exports the SAME
 * framework-agnostic derivations the web app uses — WIP evaluation + time-tracking totals/validation
 * (`@novaflow/view-blocks`), celebration coalescing (`@novaflow/view-blocks`), and the throughput
 * projection (`@novaflow/forecasting`) — so mobile renders identical results with zero per-platform
 * duplication. The bare-RN screens are thin presentation over these; no logic is reimplemented here.
 */
export {
  type ThroughputProjection,
  type TimeEntry,
  type WipLimitConfig,
} from '@novaflow/api-client';
export {
  type Celebration,
  CelebrationTracker,
  evaluateWip,
  type StatusSnapshot,
  type TimeEntryInput,
  totalTrackedSeconds,
  validateTimeEntry,
  type WipConfig,
  type WipWarning,
} from '@novaflow/view-blocks';

/**
 * A minimal mobile productivity read-model over the shared derivations: given the caller's owned tasks,
 * the owner id, the workspace WIP config, and the per-task TimeEntry totals already fetched, it produces
 * the WIP warnings + a tracked-time lookup. Pure — the RN screen renders it directly.
 */
import { evaluateWip as _evaluateWip, totalTrackedSeconds as _total, type ViewNode } from '@novaflow/view-blocks';

export interface MobileProductivityView {
  warnings: ReturnType<typeof _evaluateWip>;
  totalTrackedSeconds: number;
}

export function mobileProductivityView(input: {
  tasks: readonly ViewNode[];
  ownerId: string;
  wipLimits: Record<string, number>;
  timeEntries: readonly ViewNode[];
}): MobileProductivityView {
  return {
    warnings: _evaluateWip(input.tasks, input.ownerId, { limits: input.wipLimits }),
    totalTrackedSeconds: _total(input.timeEntries),
  };
}
