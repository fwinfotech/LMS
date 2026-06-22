import type { ActivityItem } from '@repo/novaflow-api-client';
import { useInfiniteQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

export interface ActivityFeed {
  items: ActivityItem[];
}

/**
 * Infinite activity feed (042 US3, FR-016): loads older items via the seq cursor without refetching
 * the whole history. Keyed by the ACTIVE workspace so a workspace switch purges the cache (Art. II);
 * the query error is surfaced so the feed renders a banner, never a blank screen (Art. IX).
 */
export function useActivity(): UseInfiniteQueryResult<{ pages: { items: ActivityItem[]; nextCursor: string | null }[] }> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  return useInfiniteQuery({
    queryKey: ['activity', workspaceId],
    enabled: workspaceId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => client.listActivity(pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
