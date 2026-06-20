import { cycleTimeStats, monteCarloCompletion } from '@novaflow/forecasting';
import { ValidationFailedError } from '@novaflow/shared-kernel';

import { agingWip } from './aging';
import {
  type AnalyticsNode,
  type AnalyticsRequest,
  type AnalyticsSummary,
  type ForecastMetric,
  type MetricKey,
} from './contract';

type GraphNode = AnalyticsNode;
import { cumulativeFlow } from './cfd';
import { backlogCount, cycleTimes, throughputByPeriod } from './derive';

/**
 * The single analytics projection (FR-002/FR-004): composes the promoted derivation helpers, the
 * unchanged `@novaflow/forecasting` pure functions (Monte-Carlo + cycle-time), and the new CFD +
 * aging-WIP metrics into one `AnalyticsSummary`. The server route and any client call THIS — there is
 * exactly one implementation of the math (SC-004), so the route and the helpers agree byte-for-byte
 * on identical inputs (the single-source invariant).
 *
 * Deterministic given inputs (FR-012): the only randomness — the Monte-Carlo draw — is seeded from
 * `request.seed`. Insufficient forecast history is reported as an `unavailable` marker, never a throw
 * (FR-010): the route stays a 200 with the other metrics present.
 *
 * The `request.metrics` selector (FR-016) limits which sections are computed so a mobile / large
 * caller fetches only what it renders.
 */

/** A small seedable PRNG (mulberry32) so the forecast is reproducible across calls and clients. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wants(request: AnalyticsRequest, key: MetricKey): boolean {
  return request.metrics === undefined || request.metrics.includes(key);
}

export function computeAnalytics(
  nodes: readonly GraphNode[],
  request: AnalyticsRequest,
): AnalyticsSummary {
  const now = request.now ?? Date.now();
  const { collection, periods, periodMs, doneStatus } = request;

  const backlog = backlogCount(nodes, doneStatus);
  const summary: AnalyticsSummary = { collection, now, backlog };

  // Throughput is needed both as its own section and as the forecast's empirical input, so compute
  // it once when either is requested.
  let samples: number[] | undefined;
  const needSamples = wants(request, 'throughput') || wants(request, 'forecast');
  if (needSamples) {
    samples = throughputByPeriod(nodes, { periods, now, periodMs, doneStatus });
  }

  if (wants(request, 'throughput') && samples) {
    summary.throughput = { periodMs, periods, counts: samples };
  }

  if (wants(request, 'forecast') && samples) {
    summary.forecast = forecastFrom(backlog, samples, request.seed);
  }

  if (wants(request, 'cycleTime')) {
    const cts = cycleTimes(nodes, doneStatus);
    summary.cycleTime =
      cts.length > 0 ? cycleTimeStats(cts) : { p50: 0, p85: 0, p95: 0, count: 0 };
  }

  if (wants(request, 'cfd')) {
    const range = request.cfd ?? {
      // Default range: the throughput window — [now - periods*periodMs, now], weekly buckets.
      start: now - periods * periodMs,
      end: now,
      bucketMs: periodMs,
    };
    summary.cfd = cumulativeFlow(nodes, range);
  }

  if (wants(request, 'aging')) {
    summary.aging = agingWip(nodes, {
      now,
      doneStatus,
      ...(request.ageBands ? { ageBands: request.ageBands } : {}),
    });
  }

  return summary;
}

function forecastFrom(
  backlog: number,
  samples: readonly number[],
  seed: number | undefined,
): ForecastMetric {
  try {
    const forecast = monteCarloCompletion({
      backlog,
      throughputSamples: samples,
      ...(seed !== undefined ? { random: mulberry32(seed) } : {}),
    });
    return {
      p50: forecast.p50,
      p85: forecast.p85,
      runs: forecast.runs,
      samplesUsed: forecast.samplesUsed,
      distribution: forecast.distribution,
    };
  } catch (err) {
    // monteCarloCompletion throws ValidationFailedError on <10 windows or no positive sample —
    // map it to the machine-readable unavailable marker (FR-010), never propagate as a 500.
    if (err instanceof ValidationFailedError) {
      return { unavailable: true, reason: 'INSUFFICIENT_HISTORY' };
    }
    throw err;
  }
}
