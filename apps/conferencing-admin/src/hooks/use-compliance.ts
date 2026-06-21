import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The compliance-readiness data layer (feature 014, US6). The server-computed health
 * score + checklist over the generated `@repo/conferencing-api-client` only (Article XIX).
 * `compliance:read`; each check is PASS/ATTENTION with an i18n explanation + a
 * remediation section path; foreign org → 404; non-permitted → 403.
 */

export type ComplianceDto = components['schemas']['ComplianceDto'];
export type ChecklistItemDto = components['schemas']['ChecklistItemDto'];

const KEY = 'admin-compliance';

export function useCompliance(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<ComplianceDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/compliance', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export const complianceQueryKeys = { compliance: KEY } as const;
