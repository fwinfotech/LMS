import type { ScheduleResult } from '@repo/novaflow-api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Fetch the workspace's CPM schedule (047) from GET /v1/schedule via the shared client. The query
 * key is scoped by workspace id so each tenant caches separately and a workspace switch purges the
 * cached schedule (WORKSPACE-PURGE, FR-016). The slip-risk threshold is part of the key so changing
 * it refetches.
 */
export function useSchedule(opts?: { atRiskThreshold?: number }): UseQueryResult<ScheduleResult> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const threshold = opts?.atRiskThreshold;

  return useQuery({
    queryKey: ['schedule', workspaceId, threshold ?? null],
    enabled: workspaceId !== null,
    queryFn: (): Promise<ScheduleResult> =>
      client.schedule(threshold !== undefined ? { atRiskThreshold: threshold } : {}),
  });
}
