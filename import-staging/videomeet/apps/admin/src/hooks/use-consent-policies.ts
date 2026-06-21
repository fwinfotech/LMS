import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * T038 — the admin consent-policy data layer (US2/US3). The policy catalog
 * list/get + author/publish-version/retire and the auditor acceptances view/export
 * all go through the generated `@repo/api-client` only (Article XIX); server state
 * lives in TanStack Query, keyed by org, invalidated on every mutation. Read =
 * `consent:read` (Owner/Admin/Auditor); manage = `consent:manage` (Owner/Admin,
 * MFA-gated). The version body is additive-only (no edit surface, FR-002): a
 * non-monotonic version returns 409 `CONSENT_VERSION_CONFLICT` the editor surfaces;
 * tenant isolation + the permission are server-enforced (a foreign org → 404; a
 * member lacking the permission → 403). The client never authorizes.
 */

export type ConsentPolicySummaryDto =
  components['schemas']['ConsentPolicySummaryDto'];
export type ConsentPolicyDetailDto =
  components['schemas']['ConsentPolicyDetailDto'];
export type ConsentPolicyListDto =
  components['schemas']['ConsentPolicyListDto'];
export type CreateConsentPolicyDto =
  components['schemas']['CreateConsentPolicyDto'];
export type PublishConsentVersionDto =
  components['schemas']['PublishConsentVersionDto'];
export type ConsentAcceptanceListDto =
  components['schemas']['ConsentAcceptanceListDto'];
export type ConsentAcceptanceItemDto =
  components['schemas']['ConsentAcceptanceItemDto'];

const CATALOG_KEY = 'admin-consent-policies';
const ACCEPTANCES_KEY = 'admin-consent-acceptances';

/** The org's consent-policy catalog (summaries with latest/effective version). */
export function useConsentPolicies(
  orgId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CATALOG_KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<ConsentPolicySummaryDto[]> => {
      const page = unwrap(
        await apiClient.GET('/orgs/{orgId}/consent-policies', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      );
      return page.policies;
    },
  });
}

/** One policy incl. its ordered versions (the editor source). */
export function useConsentPolicyDetail(
  orgId: string | null,
  policyId: string | null,
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [CATALOG_KEY, orgId, 'detail', policyId],
    enabled: (options.enabled ?? true) && orgId !== null && policyId !== null,
    queryFn: async (): Promise<ConsentPolicyDetailDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/consent-policies/{id}', {
          params: { path: { orgId: orgId ?? '', id: policyId ?? '' } },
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

/** Author a policy + its v1 (v1 must be version:1; duplicate key → 409). */
export function useCreateConsentPolicy(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (body: CreateConsentPolicyDto): Promise<ConsentPolicyDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/consent-policies', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/**
 * Publish a new effective version (additive-only; strictly-greater monotonic else
 * 409 `CONSENT_VERSION_CONFLICT`; >=1 localization else 422). A version bump
 * invalidates stale acceptances going forward.
 */
export function usePublishConsentVersion(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      body: PublishConsentVersionDto;
    }): Promise<ConsentPolicyDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/consent-policies/{id}/versions', {
          params: { path: { orgId: orgId ?? '', id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Retire a policy (idempotent; status → RETIRED). */
export function useRetireConsentPolicy(orgId: string | null) {
  const invalidate = useCatalogInvalidation();
  return useMutation({
    mutationFn: async (id: string): Promise<ConsentPolicyDetailDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/consent-policies/{id}/retire', {
          params: { path: { orgId: orgId ?? '', id } },
        }),
      ),
    onSuccess: invalidate,
  });
}

/**
 * The immutable acceptances for a policy (newest-first; optional version/decision
 * filters). Read-only evidence — `consent:read` (held by the Auditor).
 */
export function useConsentAcceptances(
  orgId: string | null,
  policyId: string | null,
  filters: { version?: number; decision?: ConsentAcceptanceItemDto['decision'] } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [
      ACCEPTANCES_KEY,
      orgId,
      policyId,
      filters.version ?? null,
      filters.decision ?? null,
    ],
    enabled: (options.enabled ?? true) && orgId !== null && policyId !== null,
    queryFn: async (): Promise<ConsentAcceptanceListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/consent-policies/{id}/acceptances', {
          params: {
            path: { orgId: orgId ?? '', id: policyId ?? '' },
            query: {
              ...(filters.version !== undefined ? { version: filters.version } : {}),
              ...(filters.decision !== undefined ? { decision: filters.decision } : {}),
            },
          },
        }),
      ),
  });
}

/**
 * Export the acceptances (JSON) — read-only `consent:read`. Returns the same
 * `ConsentAcceptanceListDto` shape; the caller serializes/downloads it.
 */
export function useExportConsentAcceptances(orgId: string | null) {
  return useMutation({
    mutationFn: async (id: string): Promise<ConsentAcceptanceListDto> =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/consent-policies/{id}/acceptances/export',
          {
            params: {
              path: { orgId: orgId ?? '', id },
              query: { format: 'json' },
            },
          },
        ),
      ),
  });
}

export const consentPolicyQueryKeys = {
  catalog: CATALOG_KEY,
  acceptances: ACCEPTANCES_KEY,
} as const;
