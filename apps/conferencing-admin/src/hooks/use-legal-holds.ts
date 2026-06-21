import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * The legal-hold administration data layer (feature 014, US5). GET list / POST place /
 * POST :id/lift over the generated client only (Article XIX). `retention:read` lists;
 * `legalhold:manage` (mutating + privileged) places/lifts; double-lift → 409
 * LEGAL_HOLD_CONFLICT, foreign org/scope → 404, non-Owner/Admin → 403, no MFA → 403.
 */

export type LegalHoldListDto = components['schemas']['LegalHoldListDto'];
export type LegalHoldDto = components['schemas']['LegalHoldDto'];
export type PlaceLegalHoldDto = components['schemas']['PlaceLegalHoldDto'];
export type LiftLegalHoldDto = components['schemas']['LiftLegalHoldDto'];

const KEY = 'admin-legal-holds';

export function useLegalHolds(
  orgId: string | null,
  filters: { status?: string; dataClass?: string } = {},
  options: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [KEY, orgId, filters.status ?? null, filters.dataClass ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<LegalHoldListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/legal-holds', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.status !== undefined
                ? { status: filters.status as 'ACTIVE' | 'LIFTED' }
                : {}),
              ...(filters.dataClass !== undefined
                ? {
                    dataClass: filters.dataClass as
                      | 'CHAT'
                      | 'RECORDING'
                      | 'FILE'
                      | 'ATTENDANCE'
                      | 'AUDIT_LOG',
                  }
                : {}),
            },
          },
        }),
      ),
  });
}

export function usePlaceLegalHold(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: PlaceLegalHoldDto): Promise<LegalHoldDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/legal-holds', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export function useLiftLegalHold(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; body?: LiftLegalHoldDto }): Promise<LegalHoldDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/legal-holds/{id}/lift', {
          params: { path: { orgId, id: input.id } },
          body: input.body ?? {},
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const legalHoldsQueryKeys = { holds: KEY } as const;
