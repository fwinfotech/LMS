import type { ConflictCard, ConflictStatus, ResolveChoice } from '@repo/novaflow-api-client';
import { useMutation, type UseMutationResult, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useRuntime, useSession } from '../lib/runtime-context';

/**
 * List the workspace's conflict cards (defaults to open). Keyed by the ACTIVE workspace so each
 * tenant caches separately and a workspace switch purges the cache (WORKSPACE-PURGE) — a stale card
 * can never bleed across tenants (Art. II). Surfaces the query's error so the UI renders a banner and
 * never blank-screens (Art. IX).
 */
export function useConflicts(status: ConflictStatus = 'open'): UseQueryResult<ConflictCard[]> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);

  return useQuery({
    queryKey: ['conflicts', workspaceId, status],
    enabled: workspaceId !== null,
    queryFn: () => client.listConflicts(status),
  });
}

export interface ResolveConflictVars {
  id: string;
  choice: ResolveChoice;
  value?: unknown;
}

/**
 * Resolve a conflict card and invalidate the inbox cache so the list refreshes. The mutation is
 * idempotent server-side (a re-resolve returns the existing resolution), so a retry is safe.
 */
export function useResolveConflict(): UseMutationResult<ConflictCard, unknown, ResolveConflictVars> {
  const client = useClient();
  const { queryClient } = useRuntime();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);

  return useMutation({
    mutationFn: ({ id, choice, value }: ResolveConflictVars) =>
      client.resolveConflict(id, choice, value),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['conflicts', workspaceId] });
    },
  });
}
