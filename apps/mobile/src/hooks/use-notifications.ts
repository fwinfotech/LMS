import { useQuery } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 016 — the in-app notifications/reminders + preferences data layer (US3/
 * US6). Both reads over the generated `@repo/api-client` ONLY (Article XIX);
 * server state lives in TanStack Query, keyed by org. Mirrors apps/admin's
 * use-notification-log + use-notification-lead-times.
 *
 *  - the delivery log is the in-app notifications/reminders feed (cursor-paged,
 *    `notification:read`); there is NO write/resend hook — the log is read-only;
 *  - the reminder lead-time set is the preferences display (lead-time offsets +
 *    bounds + the vertical default), `notification:read`. Editing lead-times is
 *    an Owner/Admin privileged write that stays on the admin surface — mobile
 *    shows the effective preferences read-only.
 */

export type NotificationLogListDto =
  components['schemas']['NotificationLogListDto'];
export type NotificationLogItemDto =
  components['schemas']['NotificationLogItemDto'];
export type ReminderLeadTimeDto = components['schemas']['ReminderLeadTimeDto'];
export type NotificationChannel = NotificationLogItemDto['channel'];

const LOG_KEY = 'notification-log';
const LEAD_TIME_KEY = 'notification-lead-times';

export interface NotificationLogFilters {
  kind?: string;
  status?: string;
  channel?: string;
  cursor?: string;
  limit?: number;
}

/** The in-app delivery/reminder feed (cursor-paged, read-only — US6). */
export function useNotificationLog(
  orgId: string | null,
  filters: NotificationLogFilters = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [LOG_KEY, orgId, filters],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<NotificationLogListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/log', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.kind !== undefined ? { kind: filters.kind } : {}),
              ...(filters.status !== undefined
                ? { status: filters.status }
                : {}),
              ...(filters.channel !== undefined
                ? { channel: filters.channel }
                : {}),
              ...(filters.cursor !== undefined
                ? { cursor: filters.cursor }
                : {}),
              ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
            },
          },
        }),
      ),
  });
}

/** The org reminder lead-time preferences (offsets + bounds + vertical default). */
export function useReminderLeadTimes(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [LEAD_TIME_KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<ReminderLeadTimeDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/lead-times', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export const notificationQueryKeys = {
  log: LOG_KEY,
  leadTimes: LEAD_TIME_KEY,
} as const;
