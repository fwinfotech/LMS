import type { QueuedMutation } from '@repo/novaflow-api-client';
import type { ViewNode } from '@repo/view-blocks';

/** A task for the UI, flagged with whether it's still queued (not yet confirmed by the server). */
export interface OptimisticTask extends ViewNode {
  pending: boolean;
}

/** Extract queued createNode-Task mutations as optimistic ViewNodes (so offline creates render now). */
export function optimisticTasks(mutations: readonly QueuedMutation[]): OptimisticTask[] {
  const out: OptimisticTask[] = [];
  for (const m of mutations) {
    if (m.spec.kind === 'createNode' && m.spec.input.type === 'Task') {
      out.push({
        id: m.spec.input.id ?? m.key,
        type: 'Task',
        properties: m.spec.input.properties ?? {},
        pending: true,
      });
    }
  }
  return out;
}

/**
 * Merge server tasks with queued (optimistic) tasks, deduped by id. A task confirmed by the server
 * wins over its queued twin (so it shows once, not twice, and drops the "pending" flag once synced).
 * This is what lets the mobile board show an offline create instantly without double-rendering it
 * after it syncs.
 */
export function mergeTasks(serverTasks: readonly ViewNode[], mutations: readonly QueuedMutation[]): OptimisticTask[] {
  const seen = new Set(serverTasks.map((t) => t.id));
  const merged: OptimisticTask[] = serverTasks.map((t) => ({ ...t, pending: false }));
  for (const opt of optimisticTasks(mutations)) {
    if (!seen.has(opt.id)) {
      merged.push(opt);
      seen.add(opt.id);
    }
  }
  return merged;
}
