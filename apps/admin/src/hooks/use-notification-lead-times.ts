import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * The org reminder lead-time data layer (feature 016, US3). GET / PUT the org set over
 * the generated client only (Article XIX). `notification:read` reads; `notification:manage`
 * (mutating + privileged) writes; out-of-bounds/duplicate → 422 INVALID_LEAD_TIME.
 */

export type ReminderLeadTimeDto = components['schemas']['ReminderLeadTimeDto'];
export type UpdateReminderLeadTimeDto =
  components['schemas']['UpdateReminderLeadTimeDto'];

const KEY = 'notification-lead-times';

export function useReminderLeadTimes(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<ReminderLeadTimeDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/lead-times', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useUpdateReminderLeadTimes(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: UpdateReminderLeadTimeDto,
    ): Promise<ReminderLeadTimeDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/notifications/lead-times', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const leadTimeQueryKeys = { leadTimes: KEY } as const;
