import type { CreateEdgeInput, GraphEdge } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { useSyncEngine } from './use-sync';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/** Read edges of `type` in the active workspace. Keyed by workspace so a switch purges the cache (Art. II). */
export function useEdgesByType(type: string): UseQueryResult<GraphEdge[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['edges', ws, type],
    enabled: ws !== null && type !== '',
    queryFn: () => client.edgesByType(type),
  });
}

/**
 * Create an edge through the offline-first SyncEngine (queued offline, replayed exactly-once on
 * reconnect — OFFLINE-REPLAY). On success, invalidate edge + impact queries so the UI reflects the
 * new relationship without a full page reload (FR-010).
 */
export function useCreateEdge() {
  const engine = useSyncEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEdgeInput) => engine.createEdge(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['edges'] });
      void qc.invalidateQueries({ queryKey: ['impact'] });
    },
  });
}
