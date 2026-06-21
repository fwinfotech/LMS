import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * T028/T042/T061/T066/T072/T079 — web meetings data layer (US2/US1/US4/US5/
 * US6/US7). Every call goes through the generated `@repo/api-client` only
 * (Article XIX); server state lives in TanStack Query. Scheduling truth is
 * server-authoritative — these hooks never compute occurrences or link
 * validity client-side.
 */

export type MeetingDto = components['schemas']['MeetingDto'];
export type MeetingSummaryDto = components['schemas']['MeetingSummaryDto'];
export type OccurrenceDto = components['schemas']['OccurrenceDto'];
export type JoinLinkDto = components['schemas']['JoinLinkDto'];
export type ConflictDto = components['schemas']['ConflictDto'];
export type ReminderDto = components['schemas']['ReminderDto'];
export type CreateMeetingRequestDto =
  components['schemas']['CreateMeetingRequestDto'];
export type CreateMeetingResponseDto =
  components['schemas']['CreateMeetingResponseDto'];
export type UpdateMeetingRequestDto =
  components['schemas']['UpdateMeetingRequestDto'];
export type RescheduleMeetingRequestDto =
  components['schemas']['RescheduleMeetingRequestDto'];
export type UpdateOccurrenceRequestDto =
  components['schemas']['UpdateOccurrenceRequestDto'];
export type UpdateSeriesRequestDto =
  components['schemas']['UpdateSeriesRequestDto'];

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

/** Create an instant, scheduled, or recurring meeting (FR-001..FR-003). */
export function useCreateMeeting(orgId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      body: CreateMeetingRequestDto,
    ): Promise<CreateMeetingResponseDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings', {
          params: { path: { orgId: orgId ?? '' } },
          body,
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Edit non-temporal metadata (409 INVALID_MEETING_STATE on cancelled/ended). */
export function useUpdateMeeting(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateMeetingRequestDto) =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/meetings/{meetingId}', {
          params: { path: { orgId: orgId ?? '', meetingId } },
          body,
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Reschedule a non-recurring meeting (links kept, reminders recomputed). */
export function useRescheduleMeeting(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: RescheduleMeetingRequestDto) =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/meetings/{meetingId}/reschedule', {
          params: { path: { orgId: orgId ?? '', meetingId } },
          body,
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

/** Materialized occurrences (reflects SKIPPED / override). */
export function useOccurrences(orgId: string | null, meetingId: string | null) {
  return useInfiniteQuery({
    queryKey: [KEY, orgId, meetingId, 'occurrences'],
    enabled: orgId !== null && meetingId !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/meetings/{meetingId}/occurrences',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId: meetingId ?? '' },
              query: pageParam === undefined ? {} : { cursor: pageParam },
            },
          },
        ),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Edit/reschedule a single occurrence as an override (FR-013). */
export function useUpdateOccurrence(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      occurrenceId: string;
      body: UpdateOccurrenceRequestDto;
    }) =>
      unwrap(
        await apiClient.PATCH(
          '/orgs/{orgId}/meetings/{meetingId}/occurrences/{occurrenceId}',
          {
            params: {
              path: {
                orgId: orgId ?? '',
                meetingId,
                occurrenceId: input.occurrenceId,
              },
            },
            body: input.body,
          },
        ),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Skip a single occurrence (FR-014; links revoked, reminders cancelled). */
export function useSkipOccurrence(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (occurrenceId: string) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/occurrences/{occurrenceId}/skip',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId, occurrenceId },
            },
          },
        ),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Cancel a single occurrence (FR-016; terminal, links revoked). */
export function useCancelOccurrence(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (occurrenceId: string) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/occurrences/{occurrenceId}/cancel',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId, occurrenceId },
            },
          },
        ),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Edit the whole series (FR-015; future non-overridden adopt the change). */
export function useUpdateSeries(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateSeriesRequestDto) =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/meetings/{meetingId}/series', {
          params: { path: { orgId: orgId ?? '', meetingId } },
          body,
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Cancel the whole series (FR-016; future cancelled, past retained). */
export function useCancelSeries(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/series/cancel',
          { params: { path: { orgId: orgId ?? '', meetingId } } },
        ),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Join links (url omitted on list — raw token shown only at issuance). */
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

/** Issue an additional host/participant or per-occurrence link. */
export function useIssueJoinLink(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      role: 'HOST' | 'PARTICIPANT';
      occurrenceId?: string;
    }) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/join-links',
          {
            params: { path: { orgId: orgId ?? '', meetingId } },
            body,
          },
        ),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Revoke a join link (409 JOIN_LINK_REVOKED if already revoked). */
export function useRevokeJoinLink(orgId: string | null, meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (linkId: string) => {
      unwrapVoid(
        await apiClient.DELETE(
          '/orgs/{orgId}/meetings/{meetingId}/join-links/{linkId}',
          {
            params: { path: { orgId: orgId ?? '', meetingId, linkId } },
          },
        ),
      );
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Read-only reminder schedule for a meeting (server-authoritative, US7). */
export function useReminders(orgId: string | null, meetingId: string | null) {
  return useQuery({
    queryKey: [KEY, orgId, meetingId, 'reminders'],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/meetings/{meetingId}/reminders', {
          params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
        }),
      ),
  });
}

/**
 * Fetch the `.ics` text for a meeting (US6). The contract types the body as
 * text; we read it via `parseAs: 'text'` and let the caller offer a download.
 * No bespoke fetch layer (Article XIX).
 */
export async function fetchMeetingIcs(
  orgId: string,
  meetingId: string,
  role: 'PARTICIPANT' | 'HOST',
): Promise<string> {
  return unwrap(
    await apiClient.GET('/orgs/{orgId}/meetings/{meetingId}/calendar.ics', {
      params: { path: { orgId, meetingId }, query: { role } },
      parseAs: 'text',
    }),
  );
}
