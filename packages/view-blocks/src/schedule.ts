/**
 * Critical-path schedule view selector (047). Turns the server's ScheduleResult into a
 * sortable/filterable view model the web + mobile screens render directly. Pure + framework-agnostic
 * (Principle X): no React, no fetch — just the presentation shaping (critical-first ordering, the
 * risky-only filter, and zero/empty-state flags).
 */

export type SlipRisk = 'critical' | 'at-risk' | 'safe';

/** Mirrors the api-client `ScheduledTask` DTO. */
export interface ScheduledTaskInput {
  id: string;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  slipRisk: SlipRisk;
  usedDefaultDuration: boolean;
}

/** Mirrors the api-client `ScheduleResult` DTO. */
export interface ScheduleResultInput {
  duration: number;
  criticalPath: string[];
  tasks: ScheduledTaskInput[];
}

export interface ScheduleRow extends ScheduledTaskInput {
  /** True when this task is on the critical path (slack 0). */
  critical: boolean;
}

export type ScheduleFilter = 'all' | 'risky';
export type ScheduleSort = 'critical-first' | 'slack' | 'id';

export interface ScheduleViewOptions {
  /** 'risky' shows only at-risk + critical rows (FR-012). Default 'all'. */
  filter?: ScheduleFilter;
  /** Default 'critical-first' (critical rows first, then by ascending slack). */
  sort?: ScheduleSort;
}

export interface ScheduleView {
  duration: number;
  criticalPath: string[];
  rows: ScheduleRow[];
  /** No tasks at all — render a zero state, not an error (FR-013). */
  empty: boolean;
  /** A computable but zero-duration schedule (e.g. all tasks defaulted to 0). */
  zeroDuration: boolean;
  /** True when at least one row was scheduled with the 0-day default duration. */
  hasDefaultedDurations: boolean;
}

const RISK_RANK: Record<SlipRisk, number> = { critical: 0, 'at-risk': 1, safe: 2 };

/**
 * Build the schedule view model. Rows default to critical-first (critical tasks, then ascending
 * slack, then id); `filter: 'risky'` keeps only at-risk + critical rows. Empty/zero-duration flags
 * let the screen render a zero state instead of blank-screening (FR-013/FR-014).
 */
export function buildScheduleView(
  result: ScheduleResultInput,
  options: ScheduleViewOptions = {},
): ScheduleView {
  const filter = options.filter ?? 'all';
  const sort = options.sort ?? 'critical-first';
  const criticalSet = new Set(result.criticalPath);

  let rows: ScheduleRow[] = result.tasks.map((t) => ({ ...t, critical: criticalSet.has(t.id) }));

  if (filter === 'risky') {
    rows = rows.filter((r) => r.slipRisk === 'critical' || r.slipRisk === 'at-risk');
  }

  rows = rows.sort((a, b) => {
    if (sort === 'id') return a.id.localeCompare(b.id);
    if (sort === 'slack') return a.slack - b.slack || a.id.localeCompare(b.id);
    // critical-first: critical rank, then ascending slack, then id.
    return RISK_RANK[a.slipRisk] - RISK_RANK[b.slipRisk] || a.slack - b.slack || a.id.localeCompare(b.id);
  });

  return {
    duration: result.duration,
    criticalPath: result.criticalPath,
    rows,
    empty: result.tasks.length === 0,
    zeroDuration: result.tasks.length > 0 && result.duration === 0,
    hasDefaultedDurations: result.tasks.some((t) => t.usedDefaultDuration),
  };
}
