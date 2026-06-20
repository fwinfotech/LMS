/** Per-org dunning settings the schedule derives from (subset of `BillingConfig`). */
export interface DunningConfig {
  readonly retryDaysOffsets: readonly number[];
  readonly graceDays: number;
}

/** A computed dunning schedule from a first-failure instant (042, FR-006). */
export interface DunningSchedule {
  /** Retry timestamps `firstFailedAt + offsetDays`, in ascending order. */
  readonly retryAts: readonly Date[];
  /** The grace window end `firstFailedAt + graceDays` — terminal cancel/revoke fires here if unrecovered. */
  readonly graceEndsAt: Date;
}

const addDays = (from: Date, days: number): Date =>
  new Date(from.getTime() + days * 24 * 60 * 60 * 1000);

/**
 * Derive the dunning schedule from the config and the first-failure instant (FR-006). With the shipped
 * defaults (`retryDaysOffsets = [1,3,5]`, `graceDays = 7`) this yields retries on day 1/3/5 and a terminal
 * cancel on day 7. Pure; offsets are sorted ascending; offsets at or beyond the grace window are dropped
 * (a retry after access has already closed is meaningless).
 */
export const dunningSchedule = (config: DunningConfig, firstFailedAt: Date): DunningSchedule => {
  const graceEndsAt = addDays(firstFailedAt, config.graceDays);
  const retryAts = [...config.retryDaysOffsets]
    .filter((o) => o > 0 && o < config.graceDays)
    .sort((a, b) => a - b)
    .map((o) => addDays(firstFailedAt, o));
  return { retryAts, graceEndsAt };
};

/**
 * The next retry timestamp AFTER `attemptsMade` retries have run, or null when none remain (the schedule is
 * exhausted and the terminal cancel at `graceEndsAt` applies). `attemptsMade` is 0-based: 0 → the first
 * retry, etc.
 */
export const nextRetryAt = (
  config: DunningConfig,
  firstFailedAt: Date,
  attemptsMade: number,
): Date | null => {
  const { retryAts } = dunningSchedule(config, firstFailedAt);
  return retryAts[attemptsMade] ?? null;
};
