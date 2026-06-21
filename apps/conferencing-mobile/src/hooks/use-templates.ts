import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Feature 011 — the meeting-creation template picker data layer (US1). Lists the
 * org's SELECTABLE (ACTIVE-only) templates over the generated `@repo/conferencing-api-client`
 * ONLY (Article XIX); server state lives in TanStack Query, keyed by org. The
 * picker drives the niche-aware label/prompt set: selecting a template applies
 * its full config to the new meeting in one action (the apply rides 002's
 * unchanged `POST …/meetings` with the chosen `templateId`). The client never
 * authorizes — a member lacking `meeting:create` gets a typed 403 the caller
 * branches on. Mirrors apps/web's use-templates.
 */

export type TemplateSummaryDto = components['schemas']['TemplateSummaryDto'];
export type TemplateListDto = components['schemas']['TemplateListDto'];
export type TemplateVertical = TemplateSummaryDto['vertical'];

const SELECTABLE_TEMPLATES_KEY = 'selectable-templates';

/** The ACTIVE-only catalog summaries a creator may select for a new meeting. */
export function useSelectableTemplates(orgId: string | null) {
  return useQuery({
    queryKey: [SELECTABLE_TEMPLATES_KEY, orgId],
    enabled: orgId !== null,
    queryFn: async (): Promise<TemplateSummaryDto[]> => {
      const page = unwrap(
        await apiClient.GET('/orgs/{orgId}/templates/selectable', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      );
      return page.templates;
    },
  });
}

export const templateQueryKeys = {
  selectable: SELECTABLE_TEMPLATES_KEY,
} as const;
