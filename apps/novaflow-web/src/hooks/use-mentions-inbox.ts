import type { Comment } from '@repo/novaflow-api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * "Everything I'm mentioned in" (050 US2). A reverse traversal of `mentions` edges, newest first,
 * workspace-scoped. Workspace-keyed so a tenant switch purges the cache.
 */
export function useMentionsInbox(): UseQueryResult<Comment[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['mentions-inbox', ws],
    enabled: ws !== null,
    queryFn: () => client.mentionsInbox(),
  });
}
