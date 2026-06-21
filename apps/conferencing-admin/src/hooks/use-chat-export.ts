import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T080 — the compliance chat-export data layer (US8). Read-only, over the generated
 * `@repo/conferencing-api-client` only (Article XIX). Uses the new `chat:export` permission
 * (mapped to Owner/Admin/Auditor); tenant isolation + the permission check are
 * enforced server-side (a foreign org → 404; a member lacking `chat:export` → 403
 * `PERMISSION_DENIED`, surfaced as "not permitted"). The query is gated by `enabled`
 * so the export only runs when the staff member activates the affordance.
 */

export type ChatExportDto = components['schemas']['ChatExportDto'];

const EXPORT_KEY = 'admin-chat-export';

export function useChatExport(
  orgId: string | null,
  meetingId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [EXPORT_KEY, orgId, meetingId],
    enabled: (options.enabled ?? false) && orgId !== null && meetingId !== null,
    queryFn: async (): Promise<ChatExportDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/session/{meetingId}/chat/export', {
          params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
        }),
      ),
  });
}

export const chatExportQueryKeys = { export: EXPORT_KEY } as const;
