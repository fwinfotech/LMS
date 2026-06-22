import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

import type { ViewNode } from './types';

/** Max duration for a single TimeEntry (24h); longer reported spans are likely clock-skew errors. */
export const MAX_TIME_ENTRY_SECONDS = 24 * 60 * 60;

/** The source of a tracked-time record. Mirrors the api-client `TimeEntrySource`. */
export type TimeEntrySource = 'focus' | 'manual';

/** A validated TimeEntry input (pure, framework-agnostic). */
export interface TimeEntryInput {
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  source?: TimeEntrySource;
  note?: string;
}

/** Machine-readable reasons surfaced in the validation error's details (never a 500 on bad input). */
export type TimeEntryReason =
  | 'time_entry.end_before_start'
  | 'time_entry.duration_negative'
  | 'time_entry.duration_over_cap';

/**
 * Pure validation of a TimeEntry: end ≥ start, duration ≥ 0, duration ≤ 24h cap. Throws a typed
 * `ValidationFailedError` carrying a machine-readable `reason` so the route maps it to a precise code
 * (FR-009). Shared by web (pre-submit) and the server write path (sole authority) — one source of truth.
 */
export function validateTimeEntry(input: TimeEntryInput): void {
  const start = Date.parse(input.startedAt);
  const end = Date.parse(input.endedAt);
  if (!Number.isNaN(start) && !Number.isNaN(end) && end < start) {
    throw new ValidationFailedError('TimeEntry end is before start', {
      reason: 'time_entry.end_before_start' satisfies TimeEntryReason,
    });
  }
  if (!(input.durationSeconds >= 0)) {
    throw new ValidationFailedError('TimeEntry duration is negative', {
      reason: 'time_entry.duration_negative' satisfies TimeEntryReason,
    });
  }
  if (input.durationSeconds > MAX_TIME_ENTRY_SECONDS) {
    throw new ValidationFailedError('TimeEntry duration exceeds the 24h cap', {
      reason: 'time_entry.duration_over_cap' satisfies TimeEntryReason,
    });
  }
}

/** Read a node's `durationSeconds` as a finite non-negative number (0 when absent/invalid). */
function durationOf(node: ViewNode): number {
  const v = node.properties['durationSeconds'];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * Total tracked seconds for a set of TimeEntry nodes — the EXACT sum of their durations (INV-TIME-SUM).
 * No entry is duplicated or dropped; non-TimeEntry / malformed durations contribute 0. Pure and order-
 * independent so the displayed total always equals the sum of its entries (SC-004).
 */
export function totalTrackedSeconds(entries: readonly ViewNode[]): number {
  let total = 0;
  for (const e of entries) total += durationOf(e);
  return total;
}
