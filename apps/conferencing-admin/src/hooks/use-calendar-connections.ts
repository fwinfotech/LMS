import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * Feature 019 (US3) — the calendar-connection data layer over the generated client
 * only (Article XIX). `integration:read` lists; `integration:manage` (mutating +
 * privileged, MFA-gated) connects/disconnects. Mock/no-live in this build — no live
 * OAuth/provider call. One CONNECTED connection per (org, provider): a second connect →
 * 409 CALENDAR_ALREADY_CONNECTED; disconnecting a not-connected provider → 409
 * CALENDAR_NOT_CONNECTED (server-enforced). Foreign org → 404.
 */

export type ConnectCalendarDto = components['schemas']['ConnectCalendarDto'];
export type CalendarConnectionDto = components['schemas']['CalendarConnectionDto'];
export type CalendarConnectionListDto = components['schemas']['CalendarConnectionListDto'];

export type CalendarProvider = 'GOOGLE' | 'MICROSOFT';
export type CalendarConnectionStatus = 'CONNECTED' | 'DISCONNECTED';

const KEY = 'admin-calendar-connections';

/** List the org's calendar connections. */
export function useCalendarConnections(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<CalendarConnectionListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/calendar', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

/** Connect a calendar (mock/no-live; one per provider, audited). */
export function useConnectCalendar(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ConnectCalendarDto): Promise<CalendarConnectionDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/calendar/connect', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Disconnect a calendar (stops future reconciliation, audited). */
export function useDisconnectCalendar(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<CalendarConnectionDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/calendar/{id}/disconnect', {
          params: { path: { orgId, id } },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const calendarConnectionQueryKeys = { connections: KEY } as const;
