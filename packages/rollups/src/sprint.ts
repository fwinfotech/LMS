import type { Pool } from '@novaflow/database';
import { monteCarloCompletion } from '@novaflow/forecasting';
import type { GraphNode } from '@novaflow/graph-core';
import { makeContext, NovaqlExecutor, type QueryContext } from '@novaflow/novaql';
import { type Clock, systemClock } from '@novaflow/shared-kernel';

/**
 * Sprint / Iteration roll-ups (046 US4, FR-023..FR-029). Membership is expressed by `Task part_of
 * Sprint` edges; the summary, burndown, and Monte-Carlo forecast are all derived on read from the
 * member set + the members' completion timestamps. Read-only — nothing is overwritten.
 */

const DONE = 'done';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Fixed PRNG seed so the forecast is byte-deterministic (FR-027, SC-008). */
const FORECAST_SEED = 0x9e3779b9;
const FORECAST_RUNS = 1000;

export interface SprintSummary {
  sprintId: string;
  total: number;
  complete: number;
  remaining: number;
  /** Sum of `estimate` over not-done members (missing estimate counts as 0). */
  remainingEstimate: number;
}

export interface SprintBurndownPoint {
  date: string;
  remaining: number;
}

export interface SprintBurndown {
  sprintId: string;
  points: SprintBurndownPoint[];
}

export interface SprintForecast {
  sprintId: string;
  total: number;
  remaining: number;
  p50: number | null;
  p85: number | null;
  label: string;
  /** True when throughput history is empty/insufficient (FR-029): p50/p85 are null. */
  insufficientData: boolean;
}

export interface SprintDeps {
  pool: Pool;
  clock?: Clock;
  executor?: NovaqlExecutor;
}

export type SprintViewName = 'summary' | 'burndown' | 'forecast';

const toNumber = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Deterministic mulberry32 PRNG — seeded so identical inputs yield byte-identical forecasts. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fetch the Sprint's member Tasks (reverse `part_of`). */
async function members(
  executor: NovaqlExecutor,
  ctx: QueryContext,
  workspaceId: string,
  sprintId: string,
): Promise<GraphNode[]> {
  const query = `sprints(filter: {id: ${JSON.stringify(sprintId)}}) <-part_of<- tasks`;
  const res = await executor.run(workspaceId, query, ctx);
  return res.kind === 'nodes' ? res.nodes.filter((n) => n.type === 'Task') : [];
}

export async function sprintSummary(
  deps: SprintDeps,
  workspaceId: string,
  sprintId: string,
): Promise<SprintSummary> {
  const executor = deps.executor ?? new NovaqlExecutor(deps.pool);
  const ctx = makeContext(null, deps.clock ?? systemClock);
  const tasks = await members(executor, ctx, workspaceId, sprintId);

  const total = tasks.length;
  const completeTasks = tasks.filter((t) => t.properties['status'] === DONE);
  const remainingTasks = tasks.filter((t) => t.properties['status'] !== DONE);
  const remainingEstimate = remainingTasks.reduce((s, t) => s + toNumber(t.properties['estimate']), 0);

  return {
    sprintId,
    total,
    complete: completeTasks.length,
    remaining: remainingTasks.length,
    remainingEstimate,
  };
}

/**
 * Auto burndown (FR-025): an ordered series of remaining-work points across the sprint window,
 * DERIVED from the members' completion timestamps (the `updated` time at which a member became
 * `done`) — never hand-maintained. The window spans the Sprint's `start`..`end` (or today if end is
 * in the future / absent), one point per day. Each point's `remaining` = members not yet done as of
 * that day's end.
 */
export async function sprintBurndown(
  deps: SprintDeps,
  workspaceId: string,
  sprint: GraphNode,
): Promise<SprintBurndown> {
  const executor = deps.executor ?? new NovaqlExecutor(deps.pool);
  const clock = deps.clock ?? systemClock;
  const ctx = makeContext(null, clock);
  const tasks = await members(executor, ctx, workspaceId, sprint.id);
  const now = clock.now().getTime();

  const startMs = parseMs(sprint.properties['start']) ?? minCreated(tasks) ?? now;
  const endMs = Math.min(parseMs(sprint.properties['end']) ?? now, now);

  // Completion time per done member (its `updated` timestamp). Not-done members never burn down.
  const doneAt = tasks
    .filter((t) => t.properties['status'] === DONE)
    .map((t) => parseMs(t.updated))
    .filter((ms): ms is number => ms !== null);

  const points: SprintBurndownPoint[] = [];
  const total = tasks.length;
  const firstDay = startOfDay(startMs);
  const lastDay = startOfDay(Math.max(endMs, startMs));
  for (let day = firstDay; day <= lastDay; day += DAY_MS) {
    const dayEnd = day + DAY_MS;
    const burned = doneAt.filter((ms) => ms < dayEnd).length;
    points.push({ date: new Date(day).toISOString().slice(0, 10), remaining: total - burned });
  }
  return { sprintId: sprint.id, points };
}

/**
 * Monte-Carlo completion forecast (FR-026, FR-027, FR-029). Narrates the existing deterministic
 * `monteCarloCompletion` engine: feeds the remaining count + throughput history (per-day completed
 * members within the window) and returns P50/P85 "finish K of N" with a fixed seed (P85 >= P50). When
 * throughput history is insufficient (<10 samples / none positive) it returns a clearly-flagged
 * insufficient-data result rather than a misleading certain finish or a crash.
 */
export async function sprintForecast(
  deps: SprintDeps,
  workspaceId: string,
  sprint: GraphNode,
): Promise<SprintForecast> {
  const executor = deps.executor ?? new NovaqlExecutor(deps.pool);
  const clock = deps.clock ?? systemClock;
  const ctx = makeContext(null, clock);
  const tasks = await members(executor, ctx, workspaceId, sprint.id);
  const now = clock.now().getTime();

  const total = tasks.length;
  const remaining = tasks.filter((t) => t.properties['status'] !== DONE).length;
  const complete = total - remaining;

  const throughput = dailyThroughput(tasks, now);

  // Insufficient history: empty / fewer than the engine's minimum samples or no positive throughput.
  const positive = throughput.some((c) => c > 0);
  if (throughput.length < 10 || !positive || remaining === 0) {
    return {
      sprintId: sprint.id,
      total,
      remaining,
      p50: remaining === 0 ? 0 : null,
      p85: remaining === 0 ? 0 : null,
      label:
        remaining === 0
          ? `finish ${total} of ${total}`
          : 'insufficient throughput history for a forecast',
      insufficientData: remaining !== 0,
    };
  }

  const random = mulberry32(FORECAST_SEED);
  const forecast = monteCarloCompletion({
    backlog: remaining,
    throughputSamples: throughput,
    runs: FORECAST_RUNS,
    random,
  });

  return {
    sprintId: sprint.id,
    total,
    remaining,
    p50: forecast.p50,
    p85: forecast.p85,
    // "finish K of N": at P85 we expect to complete the whole backlog, narrated as all members.
    label: `P85 finish ${complete + remaining} of ${total}`,
    insufficientData: false,
  };
}

/** Dispatch the requested view (used by the route). */
export async function sprintView(
  deps: SprintDeps,
  workspaceId: string,
  sprint: GraphNode,
  view: SprintViewName,
): Promise<SprintSummary | SprintBurndown | SprintForecast> {
  switch (view) {
    case 'burndown':
      return sprintBurndown(deps, workspaceId, sprint);
    case 'forecast':
      return sprintForecast(deps, workspaceId, sprint);
    case 'summary':
    default:
      return sprintSummary(deps, workspaceId, sprint.id);
  }
}

// --- helpers ---

function parseMs(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

function minCreated(tasks: GraphNode[]): number | null {
  const times = tasks.map((t) => parseMs(t.created)).filter((m): m is number => m !== null);
  return times.length ? Math.min(...times) : null;
}

const startOfDay = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

/** Per-day count of members completed within the sprint window up to now (oldest first). */
function dailyThroughput(tasks: GraphNode[], now: number): number[] {
  const doneAt = tasks
    .filter((t) => t.properties['status'] === DONE)
    .map((t) => parseMs(t.updated))
    .filter((ms): ms is number => ms !== null);
  if (doneAt.length === 0) return [];
  const firstDay = startOfDay(Math.min(...doneAt));
  const lastDay = startOfDay(now);
  const counts: number[] = [];
  for (let day = firstDay; day <= lastDay; day += DAY_MS) {
    counts.push(doneAt.filter((ms) => ms >= day && ms < day + DAY_MS).length);
  }
  return counts;
}
