import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * The notification template data layer (feature 016, US3). GET list / PUT one /
 * DELETE one over the generated client only (Article XIX). `notification:read` reads;
 * `notification:manage` (mutating + privileged) writes; an unknown placeholder → 422
 * NOTIFICATION_TEMPLATE_INVALID, foreign org → 404, non-Owner/Admin → 403, no MFA → 403
 * (all server-enforced).
 */

export type NotificationTemplateListDto =
  components['schemas']['NotificationTemplateListDto'];
export type NotificationTemplateDto =
  components['schemas']['NotificationTemplateDto'];
export type UpdateNotificationTemplateDto =
  components['schemas']['UpdateNotificationTemplateDto'];

const KEY = 'notification-templates';

export function useNotificationTemplates(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<NotificationTemplateListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/notifications/templates', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useUpdateNotificationTemplate(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      kind: string;
      state: string;
      locale: string;
      body: UpdateNotificationTemplateDto;
    }): Promise<NotificationTemplateDto> =>
      unwrap(
        await apiClient.PUT(
          '/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}',
          {
            params: {
              path: {
                orgId,
                kind: input.kind,
                state: input.state,
                locale: input.locale,
              },
            },
            body: input.body,
          },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export function useDeleteNotificationTemplate(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      kind: string;
      state: string;
      locale: string;
    }): Promise<NotificationTemplateDto> =>
      unwrap(
        await apiClient.DELETE(
          '/orgs/{orgId}/notifications/templates/{kind}/{state}/{locale}',
          {
            params: {
              path: {
                orgId,
                kind: input.kind,
                state: input.state,
                locale: input.locale,
              },
            },
          },
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const notificationTemplateQueryKeys = { templates: KEY } as const;
