import type { AnalyticsRequestInput, AnalyticsSummary } from '@repo/novaflow-api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Fetch the server-computed delivery-analytics summary (048). The numbers come from
 * POST /v1/analytics/summary via the shared `@repo/analytics` contract — the web app no longer
 * runs the metric math in-component (FR-005, SC-005). The query key is scoped by workspace so each
 * tenant caches separately and a workspace switch purges it (WORKSPACE-PURGE).
 */
export function useAnalytics(req: AnalyticsRequestInput = {}): UseQueryResult<AnalyticsSummary> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);

  return useQuery({
    queryKey: ['analytics', workspaceId, req],
    enabled: workspaceId !== null,
    queryFn: (): Promise<AnalyticsSummary> => client.getAnalyticsSummary(req),
  });
}
