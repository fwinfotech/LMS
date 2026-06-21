import type { components } from '@repo/conferencing-api-client';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Mobile meetings data layer (feature 002, US1/US2). Mirrors apps/web's
 * use-meetings: every call goes through the generated `@repo/conferencing-api-client` only
 * (Article XIX); server state lives in TanStack Query. Scheduling truth is
 * server-authoritative — these hooks never compute occurrences or link validity
 * client-side. Batch A covers list / detail / create / start / end / cancel and
 * the read-only join-link panel; recurrence-series edits stay on the web/admin
 * surfaces for now.
 */

export type MeetingDto = components['schemas']['MeetingDto'];
export type MeetingSummaryDto = components['schemas']['MeetingSummaryDto'];
export type OccurrenceDto = components['schemas']['OccurrenceDto'];
export type JoinLinkDto = components['schemas']['JoinLinkDto'];
export type ConflictDto = components['schemas']['ConflictDto'];
export type CreateMeetingRequestDto = components['schemas']['CreateMeetingRequestDto'];
export type CreateMeetingResponseDto = components['schemas']['CreateMeetingResponseDto'];

const KEY = 'meetings';

/** Cursor-paginated meeting list (HOST/Assistant auto-filtered server-side). */
export function useMeetingList(orgId: string | null) {
  return useInfiniteQuery({
    queryKey: [KEY, orgId],
    enabled: orgId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/meetings', {
          params: {
            path: { orgId: orgId ?? '' },
            query: pageParam === undefined ? {} : { cursor: pageParam },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** One meeting's full metadata. */
export function useMeeting(orgId: string | null, meetingId: string | null) {
  return useQuery({
    queryKey: [KEY, orgId, meetingId],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/meetings/{meetingId}', {
          params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
        }),
      ),
  });
}

/** Materialized join links (url omitted on list — raw token shown only at issuance). */
export function useJoinLinks(orgId: string | null, meetingId: string | null) {
  return useQuery({
    queryKey: [KEY, orgId, meetingId, 'join-links'],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/meetings/{meetingId}/join-links', {
          params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
        }),
      ),
  });
}

/** Create an instant, scheduled, or recurring meeting (FR-001..FR-003). */
export function useCreateMeeting(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateMeetingRequestDto): Promise<CreateMeetingResponseDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Start a scheduled meeting (SCHEDULED -> STARTED; 409 otherwise). */
export function useStartMeeting(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings/{meetingId}/start', {
          params: { path: { orgId: orgId ?? '', meetingId } },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** End a started meeting (STARTED -> ENDED; 409 otherwise). */
export function useEndMeeting(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings/{meetingId}/end', {
          params: { path: { orgId: orgId ?? '', meetingId } },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Cancel a meeting — all links invalidated immediately (SC-006). */
export function useCancelMeeting(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings/{meetingId}/cancel', {
          params: { path: { orgId: orgId ?? '', meetingId } },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
