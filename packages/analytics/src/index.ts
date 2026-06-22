// @repo/analytics — the single shared delivery-analytics contract + derivation/metric math
// (FR-004/FR-005, SC-004). Browser-safe and server-safe: no `pg`, no Node-only APIs. The sync-server
// route and every client import from here so the request shape, response shape, and metric
// definitions exist exactly once.
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

import { type AnalyticsRequest, type AnalyticsRequestInput, analyticsRequestSchema } from './contract';

export {
  type AgingOptions,
  agingWip,
} from './aging';
export { type CfdOptions, cumulativeFlow } from './cfd';
export { computeAnalytics } from './compute';
export {
  type AgeBand,
  type AgingWipItem,
  type AgingWipSummary,
  type AnalyticsNode,
  type AnalyticsRequest,
  type AnalyticsRequestInput,
  analyticsRequestSchema,
  type AnalyticsSummary,
  type CfdBucket,
  type CfdSeries,
  type CycleTimeStats,
  DEFAULT_AGE_BANDS,
  DEFAULT_COLLECTION,
  DEFAULT_DONE_STATUS,
  DEFAULT_PERIOD_MS,
  DEFAULT_PERIODS,
  type ForecastMetric,
  MAX_AGE_BANDS,
  MAX_BUCKETS,
  MAX_PERIODS,
  METRIC_KEYS,
  type MetricKey,
  type ThroughputSeries,
} from './contract';
export { backlogCount, cycleTimes, throughputByPeriod } from './derive';

/**
 * Parse + validate a raw analytics request at the boundary (FR-011). Maps a Zod failure to the
 * machine-readable `ValidationFailedError` (→ VALIDATION_FAILED / 422) so a malformed request never
 * 500s. Applies the safe defaults + clamps from the contract schema.
 */
export function parseAnalyticsRequest(input: unknown): AnalyticsRequest {
  const result = analyticsRequestSchema.safeParse(input);
  if (!result.success) {
    throw new ValidationFailedError('Invalid analytics request', {
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}

export type { AnalyticsRequestInput as AnalyticsRequestRaw };
