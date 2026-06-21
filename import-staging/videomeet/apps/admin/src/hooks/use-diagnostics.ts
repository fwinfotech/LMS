import { useQuery } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * The support-diagnostics data layer (feature 014, US3). Read-only health + a
 * SUPPORT-redacted session timeline over the generated client only (Article XIX).
 * `diagnostics:read`; bodies/files/media are already stripped server-side (the forced
 * SUPPORT profile); foreign org/session → 404; a non-permitted role → 403.
 */

export type OperationalHealthDto = components['schemas']['OperationalHealthDto'];
export type SessionTimelineResponseDto =
  components['schemas']['SessionTimelineResponseDto'];

const HEALTH_KEY = 'admin-diagnostics-health';
const TIMELINE_KEY = 'admin-diagnostics-timeline';

export function useDiagnosticsHealth(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [HEALTH_KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<OperationalHealthDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/diagnostics/health', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useDiagnosticsTimeline(
  orgId: string | null,
  sessionRef: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [TIMELINE_KEY, orgId, sessionRef],
    enabled: (options.enabled ?? false) && orgId !== null && sessionRef !== null,
    queryFn: async (): Promise<SessionTimelineResponseDto> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/admin/diagnostics/sessions/{sessionRef}/timeline',
          { params: { path: { orgId: orgId ?? '', sessionRef: sessionRef ?? '' } } },
        ),
      ),
  });
}

export const diagnosticsQueryKeys = { health: HEALTH_KEY, timeline: TIMELINE_KEY } as const;
