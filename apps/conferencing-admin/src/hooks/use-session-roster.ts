import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T068 — staff observation data layer (US4/US3 host quality view). Read-only live
 * roster + per-participant quality + active mode for an owned meeting, over the
 * generated `@repo/conferencing-api-client` only (Article XIX). Uses `session:read`
 * (non-privileged); HOST own-meeting scope + tenant isolation are enforced
 * server-side (foreign org / not-own-meeting → 404).
 */

export type SessionRosterDto = components['schemas']['SessionRosterDto'];

const ROSTER_KEY = 'admin-session-roster';

export function useSessionRoster(
  orgId: string | null,
  meetingId: string | null,
  options: { pollMs?: number } = {},
) {
  return useQuery({
    queryKey: [ROSTER_KEY, orgId, meetingId],
    enabled: orgId !== null && meetingId !== null,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<SessionRosterDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/session/{meetingId}/roster', {
          params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
        }),
      ),
  });
}
