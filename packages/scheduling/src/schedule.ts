import type { GraphEdge, GraphNode } from '@repo/graph-core';
import { NotFoundError, ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { criticalPath, fromDependsOn, slipImpact, type Task } from './cpm';

/**
 * Critical-path schedule assembler (047). Pure, framework-agnostic glue that maps the live graph
 * (`task` nodes + `depends_on` edges) onto the existing CPM engine inputs and decorates the engine's
 * output with a per-task slip-risk flag and a used-default-duration marker. The CPM math itself is
 * REUSED VERBATIM from `cpm.ts` (`criticalPath` / `fromDependsOn` / `slipImpact`) — never reimplemented.
 */

/** Per-task slip-risk classification derived from CPM slack against the at-risk threshold (FR-005). */
export type SlipRisk = 'critical' | 'at-risk' | 'safe';

/** One scheduled task in the schedule result. */
export interface ScheduledTask {
  id: string;
  /** Earliest start / finish, latest start / finish, and slack (float) from the engine. */
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  /** `critical` (slack=0) | `at-risk` (0<slack≤threshold) | `safe` (slack>threshold). */
  slipRisk: SlipRisk;
  /** True when this task carried no `estimate` and was scheduled with the 0-day default (FR-003). */
  usedDefaultDuration: boolean;
}

/** The full computed schedule result (read-time derivation, never persisted). */
export interface ScheduleResult {
  /** Overall project duration in working days. */
  duration: number;
  /** Ordered list of zero-slack task ids forming the critical path. */
  criticalPath: string[];
  tasks: ScheduledTask[];
}

/** What-if input: a candidate duration for one task. */
export interface WhatIfResult {
  baselineDuration: number;
  newDuration: number;
  movedMilestone: boolean;
}

export interface BuildScheduleOptions {
  /** Slack at or below this is `at-risk`; above is `safe`; exactly 0 is `critical`. Default 1. */
  atRiskThreshold?: number;
}

/** A task mapped from a node, retaining the default-duration marker for the result. */
interface MappedTask extends Task {
  usedDefaultDuration: boolean;
}

/**
 * Map a `task` `GraphNode` onto the engine `Task`, reading the duration from `properties.estimate`
 * with a default of 0 working days (FR-003). A non-finite or negative estimate is treated as the
 * default so the schedule stays computable. `usedDefaultDuration` records whether the default applied.
 */
export function taskFromNode(node: GraphNode): MappedTask {
  const raw = node.properties.estimate;
  const valid = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0;
  return {
    id: node.id,
    duration: valid ? raw : 0,
    usedDefaultDuration: !valid,
  };
}

/** Classify a slack value into a slip-risk flag (FR-005). */
function classify(slack: number, threshold: number): SlipRisk {
  if (slack <= 0) return 'critical';
  if (slack <= threshold) return 'at-risk';
  return 'safe';
}

function toDependsOnEdges(edges: readonly GraphEdge[]): { from: string; to: string }[] {
  return edges.map((e) => ({ from: e.from, to: e.to }));
}

/**
 * Build the decorated schedule from mapped tasks + `depends_on` edges. Calls `fromDependsOn` then
 * `criticalPath` (REUSED) and decorates each task with its slip-risk flag and default marker
 * (FR-004/FR-005). Throws `ValidationFailedError` (→ DEPENDENCY_CYCLE) on a cyclic graph via the
 * engine — never a 500 (FR-006).
 */
export function buildSchedule(
  tasks: readonly MappedTask[],
  dependsOnEdges: readonly GraphEdge[],
  options: BuildScheduleOptions = {},
): ScheduleResult {
  const threshold = options.atRiskThreshold ?? 1;
  const precedences = fromDependsOn(toDependsOnEdges(dependsOnEdges));
  const result = criticalPath(tasks, precedences);
  const defaultById = new Map(tasks.map((t) => [t.id, t.usedDefaultDuration]));

  const scheduled: ScheduledTask[] = Object.entries(result.schedule).map(([id, s]) => ({
    id,
    es: s.es,
    ef: s.ef,
    ls: s.ls,
    lf: s.lf,
    slack: s.slack,
    slipRisk: classify(s.slack, threshold),
    usedDefaultDuration: defaultById.get(id) ?? false,
  }));

  return { duration: result.duration, criticalPath: result.critical, tasks: scheduled };
}

/**
 * Run a what-if duration change for one task (FR-009/FR-010). Validates the task exists and the
 * candidate duration is a finite, non-negative number, then calls `slipImpact` (REUSED — applies the
 * duration in memory only, never persisted). Throws `NotFoundError` for an unknown task id and
 * `ValidationFailedError` for a bad duration (or a cyclic graph) — never a 500.
 */
export function runWhatIf(
  tasks: readonly MappedTask[],
  dependsOnEdges: readonly GraphEdge[],
  taskId: string,
  candidateDuration: number,
): WhatIfResult {
  if (!tasks.some((t) => t.id === taskId)) {
    throw new NotFoundError(`Task ${taskId} not found in schedule scope`, { taskId });
  }
  if (typeof candidateDuration !== 'number' || !Number.isFinite(candidateDuration) || candidateDuration < 0) {
    throw new ValidationFailedError('Candidate duration must be a finite, non-negative number', {
      duration: candidateDuration,
    });
  }
  const precedences = fromDependsOn(toDependsOnEdges(dependsOnEdges));
  return slipImpact(tasks, precedences, taskId, candidateDuration);
}
