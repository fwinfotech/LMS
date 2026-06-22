import type { TimeEntry, WipLimitConfig } from '@repo/novaflow-api-client';
import { totalTrackedSeconds, type ViewNode } from '@repo/view-blocks';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * 054 US1: per-task TimeEntry list (FR-006). Workspace-keyed so a tenant switch purges the cache and a
 * stale time log never bleeds across workspaces. All listing/aggregation logic comes from the shared
 * api-client + view-blocks derivation — this hook is thin React glue.
 */
export function useTimeEntries(taskId: string): UseQueryResult<TimeEntry[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['time-entries', ws, taskId],
    enabled: ws !== null && taskId !== '',
    queryFn: () => client.listTimeEntries(taskId),
  });
}

/**
 * 054 US2: the workspace WIP-limit configuration (FR-013). Workspace-keyed so a tenant switch purges it.
 * My Day reads this and evaluates the pure `evaluateWip` derivation over its already-fetched task set.
 */
export function useWipLimits(): UseQueryResult<WipLimitConfig> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['wip-limits', ws],
    enabled: ws !== null,
    queryFn: () => client.getWipLimits(),
  });
}

/** The exact total tracked seconds for a task, derived from its entries (INV-TIME-SUM, SC-004). */
export function useTaskTotalSeconds(taskId: string): number {
  const { data } = useTimeEntries(taskId);
  if (!data) return 0;
  // The shared derivation sums TimeEntry-shaped nodes; project the wire DTO into that minimal shape.
  const nodes: ViewNode[] = data.map((e) => ({ id: e.id, type: 'TimeEntry', properties: { durationSeconds: e.durationSeconds } }));
  return totalTrackedSeconds(nodes);
}

export interface ManualLogInput {
  taskId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  note?: string;
}

/**
 * Log a manual TimeEntry against a task (FR-005). The create is idempotency-keyed by the api-client so a
 * retry/offline replay yields exactly one entry; on success we invalidate the per-task time log AND the
 * tasks/nodes list so any total displayed elsewhere refreshes.
 */
export function useLogManualTime() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ManualLogInput) =>
      client.createTimeEntry({
        taskId: input.taskId,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        durationSeconds: input.durationSeconds,
        source: 'manual',
        ...(input.note !== undefined ? { note: input.note } : {}),
      }),
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: ['time-entries', ws, input.taskId] });
      void qc.invalidateQueries({ queryKey: ['nodes', ws] });
    },
  });
}

/**
 * Persist a stopped focus-session chunk as a focus TimeEntry (FR-004). Carries the session's per-chunk
 * idempotency key so a heartbeat/retry replay is exactly-once. Invalidates the per-task log on success.
 */
export function usePersistFocusTime() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      taskId: string;
      startedAt: string;
      endedAt: string;
      durationSeconds: number;
      idempotencyKey: string;
    }) =>
      client.createTimeEntry(
        { taskId: input.taskId, startedAt: input.startedAt, endedAt: input.endedAt, durationSeconds: input.durationSeconds, source: 'focus' },
        { idempotencyKey: input.idempotencyKey },
      ),
    onSuccess: (_data, input) => {
      void qc.invalidateQueries({ queryKey: ['time-entries', ws, input.taskId] });
      void qc.invalidateQueries({ queryKey: ['nodes', ws] });
    },
  });
}
