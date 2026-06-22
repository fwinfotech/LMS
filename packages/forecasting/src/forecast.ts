import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * Nearest-rank percentile on an already ascending-sorted array.
 *
 * @param sorted - values sorted in ascending order
 * @param p - percentile in [0, 1]
 * @throws RangeError when the array is empty or p is out of range
 */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    throw new RangeError('percentile requires a non-empty array');
  }
  if (p < 0 || p > 1 || Number.isNaN(p)) {
    throw new RangeError('percentile p must be within [0, 1]');
  }

  // Nearest-rank method: rank = ceil(p * N), 1-based, clamped to [1, N].
  const n = sorted.length;
  let rank = Math.ceil(p * n);
  if (rank < 1) {
    rank = 1;
  }
  if (rank > n) {
    rank = n;
  }

  const index = rank - 1;
  const value = sorted[index];
  if (value === undefined) {
    // Unreachable given the clamping above, but guards noUncheckedIndexedAccess.
    throw new RangeError('percentile computed an out-of-bounds index');
  }
  return value;
}

/** Input for a Monte Carlo completion forecast. */
export interface ForecastInput {
  /** Number of items remaining to complete. */
  backlog: number;
  /** Items completed per past period (the empirical throughput history). */
  throughputSamples: readonly number[];
  /** Number of simulation runs; defaults to 1000. */
  runs?: number;
  /** PRNG returning a float in [0, 1); defaults to Math.random. */
  random?: () => number;
}

/** Result of a Monte Carlo completion forecast. */
export interface Forecast {
  /** Periods to finish the backlog at the 50th percentile. */
  p50: number;
  /** Periods to finish the backlog at the 85th percentile. */
  p85: number;
  /** Number of simulation runs performed. */
  runs: number;
  /** Number of throughput samples used. */
  samplesUsed: number;
  /** Histogram mapping period-count to how many runs produced it. */
  distribution: Record<number, number>;
}

/**
 * Pure Monte Carlo forecast of how many periods are needed to burn down a
 * backlog, sampling empirically from past throughput. No ML, fully explainable.
 *
 * @throws ValidationFailedError when fewer than 10 samples are provided, or when
 *   no sample is positive (which would loop forever).
 */
export function monteCarloCompletion(input: ForecastInput): Forecast {
  const { backlog, throughputSamples } = input;
  const runs = input.runs ?? 1000;
  const random = input.random ?? Math.random;

  if (throughputSamples.length < 10) {
    throw new ValidationFailedError(
      'monteCarloCompletion requires at least 10 throughput samples',
    );
  }

  let hasPositive = false;
  for (const sample of throughputSamples) {
    if (sample > 0) {
      hasPositive = true;
      break;
    }
  }
  if (!hasPositive) {
    throw new ValidationFailedError(
      'monteCarloCompletion requires at least one positive throughput sample',
    );
  }

  const sampleCount = throughputSamples.length;
  const safetyBound = backlog + 1000;
  const periodsPerRun: number[] = [];
  const distribution: Record<number, number> = {};

  for (let run = 0; run < runs; run += 1) {
    let remaining = backlog;
    let periods = 0;

    while (remaining > 0 && periods < safetyBound) {
      const index = Math.floor(random() * sampleCount);
      const drawn = throughputSamples[index];
      // Guard noUncheckedIndexedAccess; index is in range for random() in [0,1).
      const sample = drawn ?? 0;
      remaining -= sample;
      periods += 1;
    }

    periodsPerRun.push(periods);
    distribution[periods] = (distribution[periods] ?? 0) + 1;
  }

  const sortedPeriods = [...periodsPerRun].sort((a, b) => a - b);

  return {
    p50: percentile(sortedPeriods, 0.5),
    p85: percentile(sortedPeriods, 0.85),
    runs,
    samplesUsed: sampleCount,
    distribution,
  };
}

/**
 * Summary percentiles for a set of cycle times.
 */
export function cycleTimeStats(
  cycleTimes: readonly number[],
): { p50: number; p85: number; p95: number; count: number } {
  const sorted = [...cycleTimes].sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 0.5),
    p85: percentile(sorted, 0.85),
    p95: percentile(sorted, 0.95),
    count: sorted.length,
  };
}

/**
 * Mean throughput across periods. Returns 0 for an empty array.
 */
export function throughputAverage(perPeriodCompleted: readonly number[]): number {
  if (perPeriodCompleted.length === 0) {
    return 0;
  }
  let total = 0;
  for (const value of perPeriodCompleted) {
    total += value;
  }
  return total / perPeriodCompleted.length;
}
