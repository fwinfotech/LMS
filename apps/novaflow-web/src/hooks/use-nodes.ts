import type { GraphNode } from '@repo/novaflow-api-client';
import { buildNovaQL, type Collection, type FilterState } from '@repo/view-blocks';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Fetch nodes for a collection + filter state (045 US1). The filter model compiles UI controls into a
 * NovaQL string submitted to the existing POST /v1/query path — no parallel query engine, and me()/now()
 * stay server-resolved. The query key is scoped by workspace AND the compiled query so each tenant's
 * data caches separately and a filter change refetches; on workspace switch the cache is purged
 * (WORKSPACE-PURGE), so a stale list can never bleed across tenants (FR-010).
 */
export function useNodes(
  collection: Collection,
  filters?: FilterState,
  /** When set (e.g. reopening a saved view), this exact NovaQL is run instead of the built one. */
  rawQuery?: string,
): UseQueryResult<GraphNode[]> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const novaql = rawQuery ?? buildNovaQL(collection, filters);

  return useQuery({
    queryKey: ['nodes', workspaceId, novaql],
    enabled: workspaceId !== null,
    queryFn: async (): Promise<GraphNode[]> => {
      const result = await client.query(novaql);
      return result.kind === 'nodes' ? result.nodes : [];
    },
  });
}
