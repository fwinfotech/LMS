import { z } from 'zod';

/**
 * The minimal node shape the analytics math reads. Structurally identical to the graph `GraphNode`
 * (and the api-client `GraphNode`), declared HERE so this package has no dependency on api-client or
 * graph-core — that keeps the dependency graph acyclic (api-client consumes THIS contract) and the
 * package browser-safe (no `pg`). Any `GraphNode` is assignable to it.
 */
export interface AnalyticsNode {
  properties: Record<string, unknown>;
  created: string;
  updated: string;
  deleted: string | null;
}

/**
 * The shared analytics contract (FR-004): request DTO + response DTO + metric type definitions,
 * defined exactly once and consumed identically by the server route and every client. No client
 * re-declares these shapes; both sides validate at the boundary against the Zod schemas here.
 *
 * Browser-safe and server-safe — no Node-only APIs, no `pg`. Mirrors the existing browser-safe
 * `@novaflow/forecasting` boundary so web + mobile + the sync-server all import the same module.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Safe upper bounds so a pathological request can never allocate unboundedly (Art. VII, FR-011). */
export const MAX_PERIODS = 520; // ~10 years of weekly windows
export const MAX_BUCKETS = 520;
export const MAX_AGE_BANDS = 32;
/** Floor for any bucket/period span; sub-millisecond spans are rejected by the schema. */
export const MIN_SPAN_MS = 1;

/**
 * Default analytics target collection + done status. The collection is the graph NODE TYPE the route
 * queries — `Task` is the canonical task node type (SYSTEM_NODE_TYPES), and the web `useNodes('tasks')`
 * alias resolved to it. The done status matches the old `lib/insights.ts` default.
 */
export const DEFAULT_COLLECTION = 'Task';
export const DEFAULT_DONE_STATUS = 'done';
export const DEFAULT_PERIODS = 12;
export const DEFAULT_PERIOD_MS = WEEK_MS;

/** Default age bands for aging-WIP (<1w / 1–2w / 2–4w / >4w), a common delivery convention. */
export const DEFAULT_AGE_BANDS: readonly AgeBand[] = [
  { label: '<1w', maxAgeMs: WEEK_MS },
  { label: '1-2w', maxAgeMs: 2 * WEEK_MS },
  { label: '2-4w', maxAgeMs: 4 * WEEK_MS },
  { label: '>4w', maxAgeMs: null },
];

/** Which metric sections a caller wants; absent ⇒ the full summary (FR-016). */
export const METRIC_KEYS = ['forecast', 'cycleTime', 'throughput', 'cfd', 'aging'] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

// --- request -----------------------------------------------------------------------------------

/** A configurable aging-WIP age band: items with age ≤ `maxAgeMs` (and above the prior band). */
export interface AgeBand {
  label: string;
  /** Inclusive upper bound in ms; `null` is the open-ended final band (>previous). */
  maxAgeMs: number | null;
}

const ageBandSchema = z.object({
  label: z.string().min(1).max(64),
  maxAgeMs: z.number().int().positive().nullable(),
});

const cfdRangeSchema = z
  .object({
    start: z.number().int(),
    end: z.number().int(),
    bucketMs: z.number().int().min(MIN_SPAN_MS),
  })
  .refine((r) => r.end > r.start, {
    message: 'CFD range end must be after start',
    path: ['end'],
  });

export const analyticsRequestSchema = z
  .object({
    /** Target node collection/type (default `task`). */
    collection: z.string().min(1).max(128).default(DEFAULT_COLLECTION),
    /** Reference clock in epoch-ms; absent ⇒ the server clock is used. */
    now: z.number().int().optional(),
    /** Number of throughput windows, oldest first. Clamped to [1, MAX_PERIODS]. */
    periods: z.number().int().min(1).max(MAX_PERIODS).default(DEFAULT_PERIODS),
    /** Throughput window width in ms (default one week). */
    periodMs: z.number().int().min(MIN_SPAN_MS).default(DEFAULT_PERIOD_MS),
    /** Status value treated as "done" (default `done`). */
    doneStatus: z.string().min(1).max(128).default(DEFAULT_DONE_STATUS),
    /** Seed for the Monte-Carlo draw so the forecast is reproducible (FR-012). */
    seed: z.number().int().optional(),
    /** Which sections to compute; absent ⇒ the full summary (FR-016). */
    metrics: z.array(z.enum(METRIC_KEYS)).min(1).optional(),
    /** CFD time range + bucket size; absent ⇒ derived from `now`/`periods`/`periodMs`. */
    cfd: cfdRangeSchema.optional(),
    /** Aging-WIP bands; absent ⇒ DEFAULT_AGE_BANDS. */
    ageBands: z.array(ageBandSchema).min(1).max(MAX_AGE_BANDS).optional(),
  })
  .strict();

/** The validated, defaulted request the compute layer consumes. */
export type AnalyticsRequest = z.infer<typeof analyticsRequestSchema>;
/** The raw request a client may send (pre-defaults). */
export type AnalyticsRequestInput = z.input<typeof analyticsRequestSchema>;

// --- response metrics --------------------------------------------------------------------------

/** Monte-Carlo completion forecast, or an unavailable marker when history is insufficient. */
export type ForecastMetric =
  | {
      p50: number;
      p85: number;
      runs: number;
      samplesUsed: number;
      distribution: Record<number, number>;
    }
  | { unavailable: true; reason: 'INSUFFICIENT_HISTORY' };

/** Percentile summary over completed-item cycle times (days). */
export interface CycleTimeStats {
  p50: number;
  p85: number;
  p95: number;
  count: number;
}

/** Per-period completed-item counts, oldest first. */
export interface ThroughputSeries {
  periodMs: number;
  periods: number;
  /** Oldest window first; the most recent window is last. */
  counts: number[];
}

/** One CFD bucket: a per-status cumulative count at the bucket's right edge. */
export interface CfdBucket {
  /** Epoch-ms of the bucket's right edge (inclusive cutoff for cumulative counting). */
  t: number;
  /** status → cumulative count of items that had arrived at-or-before `t`. */
  counts: Record<string, number>;
}

/** Cumulative-flow series: ordered buckets + the ordered status bands. */
export interface CfdSeries {
  /** Status bands in stable display order (every distinct status encountered). */
  bands: string[];
  buckets: CfdBucket[];
}

/** One in-progress (not-done) item's open age. Carries no node id / properties (FR-003). */
export interface AgingWipItem {
  /** Open age in ms, = now - created. */
  ageMs: number;
  /** Index of the age band this item falls into (into `AgingWipSummary.bands`). */
  band: number;
}

/** Aging-WIP summary: the in-progress items' ages + per-band counts. */
export interface AgingWipSummary {
  now: number;
  bands: AgeBand[];
  /** Count of in-progress items per band (parallel to `bands`). */
  bandCounts: number[];
  items: AgingWipItem[];
}

/** The full delivery-analytics summary for a workspace + collection at a given `now`. */
export interface AnalyticsSummary {
  collection: string;
  now: number;
  backlog: number;
  forecast?: ForecastMetric;
  cycleTime?: CycleTimeStats;
  throughput?: ThroughputSeries;
  cfd?: CfdSeries;
  aging?: AgingWipSummary;
}

export { DAY_MS, WEEK_MS };
