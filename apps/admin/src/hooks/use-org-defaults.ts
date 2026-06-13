import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * The org-meeting-defaults data layer (feature 014, US1). GET/PUT over the generated
 * `@repo/api-client` only (Article XIX). `org:settings:read` reads; `org:settings:update`
 * (mutating + privileged) writes; tenant isolation + the permission/MFA gate are
 * enforced server-side (foreign org → 404; non-Owner/Admin → 403; no MFA → 403).
 */

export type OrgMeetingDefaultsDto = components['schemas']['OrgMeetingDefaultsDto'];
export type UpdateOrgMeetingDefaultsDto =
  components['schemas']['UpdateOrgMeetingDefaultsDto'];

const KEY = 'admin-org-defaults';

export function useOrgDefaults(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<OrgMeetingDefaultsDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/meeting-defaults', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useUpdateOrgDefaults(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateOrgMeetingDefaultsDto): Promise<OrgMeetingDefaultsDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/admin/meeting-defaults', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const orgDefaultsQueryKeys = { defaults: KEY } as const;
