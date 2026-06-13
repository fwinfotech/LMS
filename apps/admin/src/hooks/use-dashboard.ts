import { useQuery } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * The org dashboard data layer (feature 014, US2). A read-only, org-scoped composition
 * (counts + recent activity + health band + checklist summary) over the generated
 * `@repo/api-client` only (Article XIX). `org:settings:read`; recent activity is the 009
 * audit explorer rendered with the viewer's redaction; foreign org → 404; non-permitted → 403.
 */

export type DashboardDto = components['schemas']['DashboardDto'];

const KEY = 'admin-dashboard';

export function useDashboard(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<DashboardDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/dashboard', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export const dashboardQueryKeys = { dashboard: KEY } as const;
