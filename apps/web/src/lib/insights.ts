import type { GraphNode } from '@novaflow/api-client';

/**
 * Pure delivery-analytics helpers that derive forecasting/cycle-time inputs from the task graph,
 * client-side (the forecasting package is browser-safe). Deterministic given their inputs — the
 * randomness lives only in the Monte Carlo draw, which the caller seeds.
 */
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function completedAt(task: GraphNode): number | undefined {
  const ms = Date.parse(task.updated);
  return Number.isNaN(ms) ? undefined : ms;
}

const isDone = (task: GraphNode, doneStatus: string): boolean => task.properties['status'] === doneStatus;

/** Tasks not yet in the done state (the remaining backlog). */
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
    if (!isDone(task, doneStatus)) continue;
    const start = Date.parse(task.created);
    const end = Date.parse(task.updated);
    if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
    out.push((end - start) / DAY_MS);
  }
  return out;
}
