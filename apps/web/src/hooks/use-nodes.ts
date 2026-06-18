import type { GraphNode } from '@novaflow/api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Fetch nodes for a NovaQL collection (e.g. "tasks"). The query key is scoped by workspace so each
 * tenant's data caches separately; on workspace switch the whole cache is purged (WORKSPACE-PURGE),
 * so a stale list can never bleed across tenants.
 */
export function useNodes(collection: string): UseQueryResult<GraphNode[]> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);

  return useQuery({
    queryKey: ['nodes', workspaceId, collection],
    enabled: workspaceId !== null,
    queryFn: async (): Promise<GraphNode[]> => {
      const result = await client.query(collection);
      return result.kind === 'nodes' ? result.nodes : [];
    },
  });
}
