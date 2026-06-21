import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The delivery-log read data layer (feature 016, US6). Cursor-paginated list + get-one
 * over the generated client only (Article XIX). `notification:read` (Owner/Admin/Auditor);
 * there is NO write/resend hook — the log is strictly read-only.
 */

export type NotificationLogListDto = components['schemas']['NotificationLogListDto'];
export type NotificationLogItemDto = components['schemas']['NotificationLogItemDto'];
export type NotificationLogEntryDto = components['schemas']['NotificationLogEntryDto'];

const KEY = 'notification-log';

export interface NotificationLogFilters {
  kind?: string;
  status?: string;
  channel?: string;
  cursor?: string;
  limit?: number;
}

export function useNotificationLog(
  orgId: string | null,
  filters: NotificationLogFilters = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, orgId, filters],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<NotificationLogListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/log', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.kind !== undefined ? { kind: filters.kind } : {}),
              ...(filters.status !== undefined ? { status: filters.status } : {}),
              ...(filters.channel !== undefined ? { channel: filters.channel } : {}),
              ...(filters.cursor !== undefined ? { cursor: filters.cursor } : {}),
              ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
            },
          },
        }),
      ),
  });
}

export function useNotificationLogEntry(
  orgId: string | null,
  id: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, orgId, 'entry', id],
    enabled: (options.enabled ?? true) && orgId !== null && id !== null,
    queryFn: async (): Promise<NotificationLogEntryDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/log/{id}', {
          params: { path: { orgId: orgId ?? '', id: id ?? '' } },
        }),
      ),
  });
}

export const notificationLogQueryKeys = { log: KEY } as const;
