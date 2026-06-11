import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * T087/T088 — admin meetings + delegations data layer (US8, R14). Org-wide
 * meeting administration uses `meeting:read:any`; delegation grant/revoke uses
 * the privileged (MFA-gated) `meeting:delegate:manage`. Every call goes through
 * the generated `@repo/api-client` only (Article XIX).
 */

export type MeetingSummaryDto = components['schemas']['MeetingSummaryDto'];
export type DelegationDto = components['schemas']['DelegationDto'];

const MEETINGS_KEY = 'admin-meetings';
const DELEGATIONS_KEY = 'admin-delegations';

/** Org-wide meeting list (Owner/Admin/Auditor; cursor pagination). */
export function useAdminMeetingList(
  orgId: string | null,
  status: MeetingSummaryDto['status'] | '',
) {
  return useInfiniteQuery({
    queryKey: [MEETINGS_KEY, orgId, status],
    enabled: orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/meetings', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(status === '' ? {} : { status }),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Delegation list (Owner/Admin org-wide; others self-scoped). */
export function useDelegationList(
  orgId: string | null,
  filter: { hostAccountId?: string; assistantAccountId?: string },
) {
  return useInfiniteQuery({
    queryKey: [DELEGATIONS_KEY, orgId, filter],
    enabled: orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/delegations', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              ...(filter.hostAccountId !== undefined &&
              filter.hostAccountId !== ''
                ? { hostAccountId: filter.hostAccountId }
                : {}),
              ...(filter.assistantAccountId !== undefined &&
              filter.assistantAccountId !== ''
                ? { assistantAccountId: filter.assistantAccountId }
                : {}),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Grant an Assistant→Host scheduling delegation (privileged, MFA-gated). */
export function useGrantDelegation(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      hostAccountId: string;
      assistantAccountId: string;
    }) =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/delegations', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [DELEGATIONS_KEY] }),
  });
}

/** Revoke a delegation (409 if already revoked). */
export function useRevokeDelegation(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (delegationId: string) => {
      unwrapVoid(
        await apiClient.DELETE('/orgs/{orgId}/delegations/{delegationId}', {
          params: { path: { orgId: orgId ?? '', delegationId } },
        }),
      );
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [DELEGATIONS_KEY] }),
  });
}

/** Active members (for the delegation host/assistant pickers). */
export function useActiveMembers(orgId: string | null) {
  return useInfiniteQuery({
    queryKey: ['admin-members-active', orgId],
    enabled: orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/members', {
          params: {
            path: { orgId: orgId ?? '' },
            query: {
              status: 'ACTIVE',
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
