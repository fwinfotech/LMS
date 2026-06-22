import { type AnalyticsNode, DAY_MS, WEEK_MS } from './contract';

type GraphNode = AnalyticsNode;

/**
 * Pure delivery-analytics helpers that derive forecasting/cycle-time inputs from the task graph.
 * Promoted verbatim out of `apps/web/src/lib/insights.ts` (FR-005) so the derivation lives in
 * exactly one place (SC-004), reused by the server route and any client. Deterministic given their
 * inputs — the only randomness lives in the Monte-Carlo draw, which the caller seeds.
 *
 * The soft-delete / unparseable-timestamp / inverted-time guards are kept exactly as the original
 * web behavior (FR-013): a malformed node is excluded, never throws.
 */

function completedAt(task: GraphNode): number | undefined {
  const ms = Date.parse(task.updated);
  return Number.isNaN(ms) ? undefined : ms;
}

const isDone = (task: GraphNode, doneStatus: string): boolean =>
  task.properties['status'] === doneStatus;

/** Tasks not yet in the done state (the remaining backlog). Soft-deleted are excluded. */
export function backlogCount(tasks: readonly GraphNode[], doneStatus = 'done'): number {
  return tasks.filter((t) => !isDone(t, doneStatus) && t.deleted === null).length;
}

/**
 * Empirical throughput: how many tasks were completed in each of the last `periods` windows, oldest
 * first. Completion is approximated by the task's `updated` time. Feeds monteCarloCompletion.
 */
export function throughputByPeriod(
  tasks: readonly GraphNode[],
  opts: { periods: number; now: number; periodMs?: number; doneStatus?: string },
): number[] {
  const periodMs = opts.periodMs ?? WEEK_MS;
  const doneStatus = opts.doneStatus ?? 'done';
  const counts = new Array<number>(opts.periods).fill(0);
  for (const task of tasks) {
    if (task.deleted !== null) continue;
    if (!isDone(task, doneStatus)) continue;
    const done = completedAt(task);
    if (done === undefined) continue;
    const ago = opts.now - done;
    if (ago < 0) continue;
    const idx = Math.floor(ago / periodMs);
    if (idx < opts.periods) {
      const p = opts.periods - 1 - idx; // most recent window last
      counts[p] = (counts[p] ?? 0) + 1;
    }
  }
  return counts;
}

/** Cycle time (days) of each completed task: updated - created, when both parse and are ordered. */
export function cycleTimes(tasks: readonly GraphNode[], doneStatus = 'done'): number[] {
  const out: number[] = [];
  for (const task of tasks) {
    if (task.deleted !== null) continue;
    if (!isDone(task, doneStatus)) continue;
    const start = Date.parse(task.created);
    const end = Date.parse(task.updated);
    if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
    out.push((end - start) / DAY_MS);
  }
  return out;
}
