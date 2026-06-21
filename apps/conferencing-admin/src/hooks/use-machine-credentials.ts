import type { components } from '@repo/conferencing-api-client';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * Feature 019 (US4) — the machine-credential data layer over the generated client
 * only (Article XIX). `integration:read` lists (never the secret/hash);
 * `integration:manage` (mutating + privileged, MFA-gated) issues/rotates/revokes/scopes.
 * The plaintext secret is returned ONCE on issue/rotate; the store thereafter holds
 * only a hash. Over-scope → 403 INTEGRATION_SCOPE_EXCEEDS_ISSUER; no MFA → 403
 * MFA_ENROLLMENT_REQUIRED; foreign org → 404; AUDITOR write → 403 (all server-enforced).
 */

export type IssueCredentialDto = components['schemas']['IssueCredentialDto'];
export type IssuedCredentialDto = components['schemas']['IssuedCredentialDto'];
export type CredentialItemDto = components['schemas']['CredentialItemDto'];
export type CredentialListDto = components['schemas']['CredentialListDto'];
export type SetScopeDto = components['schemas']['SetScopeDto'];

export type CredentialStatus = 'ACTIVE' | 'ROTATED' | 'REVOKED' | 'EXPIRED';

const KEY = 'admin-machine-credentials';

/** List the org's machine credentials (cursor-paged, never the secret). */
export function useMachineCredentials(
  orgId: string | null,
  filters: { status?: CredentialStatus } = {},
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [KEY, orgId, filters.status ?? null],
    enabled: (options.enabled ?? true) && orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }): Promise<CredentialListDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/integrations/credentials', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filters.status !== undefined ? { status: filters.status } : {}),
              ...(pageParam !== undefined ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** Issue a credential — returns the plaintext secret EXACTLY ONCE. */
export function useIssueCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: IssueCredentialDto): Promise<IssuedCredentialDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/credentials', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Rotate a credential — the old secret stops working; a new one is shown once. */
export function useRotateCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<IssuedCredentialDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/credentials/{id}/rotate', {
          params: { path: { orgId, id } },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Revoke a credential — immediate default-deny on every call (idempotent). */
export function useRevokeCredential(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<CredentialItemDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/integrations/credentials/{id}/revoke', {
          params: { path: { orgId, id } },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Narrow a credential's scope within bounds (no escalation). */
export function useSetCredentialScope(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; body: SetScopeDto }): Promise<CredentialItemDto> =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/integrations/credentials/{id}/scope', {
          params: { path: { orgId, id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const machineCredentialQueryKeys = { credentials: KEY } as const;
