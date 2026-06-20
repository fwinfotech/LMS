import { readString, type ViewNode } from './types';

/** The done status that triggers a completion celebration. */
export const DONE_STATUS = 'done';

/** A point-in-time status snapshot keyed by task id (the prior render's statuses). */
export type StatusSnapshot = Record<string, string>;

/** A coalesced celebration for one batch of genuine open→done transitions. */
export interface Celebration {
  /** The task ids that newly transitioned into done in this batch. */
  taskIds: string[];
  /** How many tasks completed in this batch (taskIds.length); drives "N tasks done!". */
  count: number;
  /** A stable key for this celebration event (sorted task ids) so dismissal is idempotent. */
  key: string;
}

const statusOf = (node: ViewNode, statusField: string): string | undefined =>
  readString(node, statusField);

/**
 * Detect genuine open→done transitions between a prior status snapshot and the current task set, and
 * COALESCE them into at most one celebration per batch (FR-018/FR-019). A task celebrates only when its
 * status was something OTHER than done before and is done now — an idempotent re-save of an already-done
 * task (done→done) never re-fires (edge case: reopening then recompleting DOES fire, because the prior
 * snapshot then holds a non-done status). Returns `null` when nothing newly completed. Pure.
 */
export function detectCompletions(
  prior: StatusSnapshot,
  current: readonly ViewNode[],
  statusField = 'status',
): Celebration | null {
  const newlyDone: string[] = [];
  for (const task of current) {
    if (statusOf(task, statusField) !== DONE_STATUS) continue;
    const before = prior[task.id];
    // Genuine transition: previously known AND not already done. (An unknown prior status is treated as
    // "not a transition" so the first render of an already-done task does not spuriously celebrate.)
    if (before !== undefined && before !== DONE_STATUS) newlyDone.push(task.id);
  }
  if (newlyDone.length === 0) return null;
  const sorted = [...newlyDone].sort();
  return { taskIds: sorted, count: sorted.length, key: sorted.join(',') };
}

/** Build a status snapshot from a task set (the basis for the next transition detection). */
export function snapshotStatuses(tasks: readonly ViewNode[], statusField = 'status'): StatusSnapshot {
  const snap: StatusSnapshot = {};
  for (const task of tasks) {
    const s = statusOf(task, statusField);
    if (s !== undefined) snap[task.id] = s;
  }
  return snap;
}

/**
 * Stateful, framework-agnostic celebration tracker: feed it successive task sets; it diffs against the
 * previous snapshot, coalesces a batch into one celebration, and suppresses celebrations whose key was
 * already seen/dismissed (so a celebration never re-appears on refresh for the same event). The web/RN
 * components are thin wrappers over this — no per-platform duplication (FR-024).
 */
export class CelebrationTracker {
  private snapshot: StatusSnapshot = {};
  private readonly seen = new Set<string>();
  private initialized = false;

  constructor(private readonly statusField = 'status') {}

  /**
   * Observe the latest task set. Returns a fresh celebration to show, or null. The first observation
   * only seeds the baseline (no celebration) so an initial load of done tasks never celebrates.
   */
  observe(tasks: readonly ViewNode[]): Celebration | null {
    if (!this.initialized) {
      this.snapshot = snapshotStatuses(tasks, this.statusField);
      this.initialized = true;
      return null;
    }
    const next = snapshotStatuses(tasks, this.statusField);
    // A genuine reopen (done → non-done) makes a future re-completion a NEW event: forget any seen
    // celebration key that involves this task, so reopen→recomplete re-fires (edge case) while an
    // idempotent done→done re-save stays suppressed.
    for (const [id, prevStatus] of Object.entries(this.snapshot)) {
      if (prevStatus === DONE_STATUS && next[id] !== undefined && next[id] !== DONE_STATUS) {
        this.forgetTask(id);
      }
    }
    const celebration = detectCompletions(this.snapshot, tasks, this.statusField);
    this.snapshot = next;
    if (celebration === null || this.seen.has(celebration.key)) return null;
    this.seen.add(celebration.key);
    return celebration;
  }

  /** Drop any seen celebration key that includes `taskId` (called when that task is reopened). */
  private forgetTask(taskId: string): void {
    for (const key of this.seen) {
      if (key === taskId || key.split(',').includes(taskId)) this.seen.delete(key);
    }
  }

  /** Mark a celebration dismissed so it is never shown again (idempotent). */
  dismiss(key: string): void {
    this.seen.add(key);
  }
}
