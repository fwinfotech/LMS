/**
 * Empirical throughput projection (054 US3, FR-020..FR-023): completed-tasks-per-period over a window,
 * timezone-consistent and reopen-safe, shaped so `samples` plugs directly into
 * {@link ForecastInput.throughputSamples}. Pure and framework-agnostic — the sync-server route (epic 048
 * consumer), web, and mobile all reuse it unchanged. Empty window ⇒ a well-formed zero series, never an
 * error.
 */

/** Period granularity for throughput bucketing. */
export type ThroughputPeriod = 'day' | 'week';

/**
 * One completion event: a task reached `done` at `completedAt` (epoch ms). A task may appear MORE than
 * once (completed → reopened → recompleted); the projection counts it ONCE per period (reopen-safe).
 */
export interface CompletionEvent {
  taskId: string;
  completedAt: number;
}

/** One period bucket: its start (ISO) and the distinct completed-task count within it. */
export interface ThroughputBucket {
  start: string;
  count: number;
}

/** The empirical throughput series; `samples === buckets.map(b => b.count)`. */
export interface ThroughputProjection {
  period: ThroughputPeriod;
  timezoneOffsetMinutes: number;
  buckets: ThroughputBucket[];
  samples: number[];
}

export interface ThroughputOptions {
  period: ThroughputPeriod;
  /** Number of trailing periods to include (≥ 1). */
  window: number;
  /** "Now" as epoch ms (injected for determinism). */
  nowMs: number;
  /**
   * Timezone offset in minutes to ADD to UTC to get local time (e.g. -480 for UTC-8), so a task done at
   * 11pm local lands in the correct local day. Default 0 (UTC). Consistent across all buckets (FR-022).
   */
  timezoneOffsetMinutes?: number;
}

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Local-day start (epoch ms, in the offset's local frame, returned as the UTC instant of that start). */
function localPeriodStart(ms: number, period: ThroughputPeriod, offsetMin: number): number {
  const offsetMs = offsetMin * 60_000;
  const local = ms + offsetMs;
  if (period === 'day') {
    const dayStartLocal = Math.floor(local / DAY_MS) * DAY_MS;
    return dayStartLocal - offsetMs;
  }
  // Week buckets are aligned to the same local-day grid, anchored on Monday (ISO weeks). The Unix epoch
  // (1970-01-01) was a Thursday; shift by 4 days so week boundaries fall on Monday 00:00 local.
  const MONDAY_SHIFT_MS = 4 * DAY_MS;
  const weekStartLocal = Math.floor((local - MONDAY_SHIFT_MS) / WEEK_MS) * WEEK_MS + MONDAY_SHIFT_MS;
  return weekStartLocal - offsetMs;
}

/**
 * Project completion events into a per-period throughput series over the trailing `window` periods.
 *
 * Reopen-safe: a task completed multiple times within the SAME period is counted once for that period
 * (distinct task ids per bucket). The same task completed in two DIFFERENT periods counts in each (it was
 * genuinely finished in each period). Buckets are chronological (oldest first); `samples` mirrors the
 * counts so it feeds forecasting directly. An empty event set yields all-zero buckets (not an error).
 */
export function projectThroughput(
  events: readonly CompletionEvent[],
  options: ThroughputOptions,
): ThroughputProjection {
  const period = options.period;
  const window = Math.max(1, Math.floor(options.window));
  const offsetMin = options.timezoneOffsetMinutes ?? 0;
  const stepMs = period === 'day' ? DAY_MS : WEEK_MS;

  // The current period's start, then the trailing window of period starts (oldest first).
  const currentStart = localPeriodStart(options.nowMs, period, offsetMin);
  const bucketStarts: number[] = [];
  for (let i = window - 1; i >= 0; i -= 1) bucketStarts.push(currentStart - i * stepMs);

  // For each bucket index, the SET of distinct task ids completed in it (reopen-safe de-dup).
  const distinctPerBucket = bucketStarts.map(() => new Set<string>());
  const earliest = bucketStarts[0]!;
  const afterLast = currentStart + stepMs;

  for (const ev of events) {
    if (ev.completedAt < earliest || ev.completedAt >= afterLast) continue;
    const evStart = localPeriodStart(ev.completedAt, period, offsetMin);
    const idx = Math.round((evStart - earliest) / stepMs);
    const set = distinctPerBucket[idx];
    if (set) set.add(ev.taskId);
  }

  const buckets: ThroughputBucket[] = bucketStarts.map((start, i) => ({
    start: new Date(start).toISOString(),
    count: distinctPerBucket[i]!.size,
  }));

  return {
    period,
    timezoneOffsetMinutes: offsetMin,
    buckets,
    samples: buckets.map((b) => b.count),
  };
}
