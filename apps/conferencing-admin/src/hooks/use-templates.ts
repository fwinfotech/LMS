import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T061 — the admin template-catalog data layer (US5). The catalog list/get +
 * create/clone/edit/archive all go through the generated `@repo/conferencing-api-client` only
 * (Article XIX); server state lives in TanStack Query, keyed by org, invalidated on
 * every mutation. Read = `template:read` (Owner/Admin/Auditor); manage =
 * `template:manage` (Owner/Admin). Validate-on-write is server-authoritative — a
 * malformed `config` returns 422 `TEMPLATE_CONFIG_INVALID` the editor surfaces by
 * field; tenant isolation + the permission are enforced server-side (a foreign org
 * → 404; a member lacking the permission → 403). The client never authorizes.
 */

export type TemplateSummaryDto = components['schemas']['TemplateSummaryDto'];
export type TemplateDetailDto = components['schemas']['TemplateDetailDto'];
export type TemplateListDto = components['schemas']['TemplateListDto'];
export type CreateTemplateDto = components['schemas']['CreateTemplateDto'];
export type CloneTemplateDto = components['schemas']['CloneTemplateDto'];
export type UpdateTemplateDto = components['schemas']['UpdateTemplateDto'];

const CATALOG_KEY = 'admin-templates';

/** The org's template catalog (summaries; status filter optional). */
export function useTemplateCatalog(
  orgId: string | null,
  filters: { status?: string; vertical?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CATALOG_KEY, orgId, filters.status ?? null, filters.vertical ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<TemplateSummaryDto[]> => {
      const page = unwrap(
        await apiClient.GET('/orgs/{orgId}/templates', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.status !== undefined ? { status: filters.status } : {}),
              ...(filters.vertical !== undefined ? { vertical: filters.vertical } : {}),
            },
          },
        }),
      );
      return page.templates;
    },
  });
}

/** One template incl. the full validated config (the editor source). */
export function useTemplateDetail(
  orgId: string | null,
  templateId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CATALOG_KEY, orgId, 'detail', templateId],
    enabled: (options.enabled ?? true) && orgId !== null && templateId !== null,
    queryFn: async (): Promise<TemplateDetailDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/templates/{id}', {
          params: { path: { orgId: orgId ?? '', id: templateId ?? '' } },
        }),
      ),
  });
}

function useCatalogInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [CATALOG_KEY] });
  };
}

/** Create a template (validate-on-write 422). */
export function useCreateTemplate(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (body: CreateTemplateDto): Promise<TemplateDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/templates', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Clone a template (a copy of the source config; optional name/description). */
export function useCloneTemplate(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (input: { id: string; body: CloneTemplateDto }): Promise<TemplateDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/templates/{id}/clone', {
          params: { path: { orgId: orgId ?? '', id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Edit a template within the schema (config re-validated in full; 422 on malformed). */
export function useUpdateTemplate(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      body: UpdateTemplateDto;
    }): Promise<TemplateDetailDto> =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/templates/{id}', {
          params: { path: { orgId: orgId ?? '', id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Archive a template (idempotent; ARCHIVED templates are not selectable). */
export function useArchiveTemplate(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (id: string): Promise<TemplateDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/templates/{id}/archive', {
          params: { path: { orgId: orgId ?? '', id } },
        }),
      ),
    onSuccess: invalidate,
  });
}

export const templateQueryKeys = { catalog: CATALOG_KEY } as const;
