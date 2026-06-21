import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The per-data-class retention data layer (feature 014, US4). GET list / PUT one class
 * over the generated client only (Article XIX). `retention:read` reads; `retention:manage`
 * (mutating + privileged) writes; out-of-bounds → 400 RETENTION_OUT_OF_BOUNDS, foreign
 * org → 404, non-Owner/Admin → 403, no MFA → 403 (all server-enforced).
 */

export type RetentionListDto = components['schemas']['RetentionListDto'];
export type RetentionItemDto = components['schemas']['RetentionItemDto'];
export type UpdateRetentionDto = components['schemas']['UpdateRetentionDto'];

export type RetentionDataClass =
  | 'CHAT'
  | 'RECORDING'
  | 'FILE'
  | 'ATTENDANCE'
  | 'AUDIT_LOG'
  // Feature 016 — the delivery-log evidence class (now a configurable retention class).
  | 'NOTIFICATION_LOG';

const KEY = 'admin-retention';

export function useRetention(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<RetentionListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/retention', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useUpdateRetention(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      dataClass: RetentionDataClass;
      body: UpdateRetentionDto;
    }): Promise<RetentionItemDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/admin/retention/{dataClass}', {
          params: { path: { orgId, dataClass: input.dataClass } },
          body: input.body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const retentionQueryKeys = { retention: KEY } as const;
