import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import {
  type AssessmentListItem,
  mapAssessmentList,
  mapSubmissions,
  mapTake,
  type SubmissionView,
  type TakeView,
} from './assessments';
import { type ConsentStatus, mapConsents } from './consent';
import {
  type JoinCoordinate,
  type LiveSessionView,
  mapJoinCoordinate,
  mapLiveSession,
  mapLiveSessions,
} from './live-sessions';
import {
  mapCatalogPage,
  mapCourse,
  mapCurriculum,
  mapEnrollments,
  mapProgramCredentials,
  mapProgramProgress,
  mapProgress,
} from './mappers';
import { qk } from './query-keys';
import {
  type LocaleOption,
  mapLocales,
  mapPreferences,
  mapProfile,
  mapSessions,
  type PreferencesView,
  type ProfileView,
  type SessionView,
} from './settings';
import {
  mapPosts,
  mapRating,
  mapReviews,
  mapThreads,
  type RatingSummary,
  type ReviewView,
  type ThreadPost,
  type ThreadSummary,
} from './social';
import { mapTicketDetail, mapTickets, type TicketDetail, type TicketSummary } from './support';
import type {
  CatalogPage,
  CourseCurriculum,
  CourseProgressView,
  CourseSummary,
  EnrollmentSummary,
  ProgramCredential,
  ProgramProgressView,
} from './types';
import { useApiClient } from './use-api-client';

/**
 * Learner data hooks (slice 205). Thin TanStack Query wrappers over the typed client; each maps the
 * untyped `{ data }` envelope through a defensive mapper. Consumed by Home/Course screens in 206.
 */

export function useEnrollments(): UseQueryResult<EnrollmentSummary[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.enrollments(),
    queryFn: async () => {
      const res = await client.GET('/me/enrollments');
      return mapEnrollments(res.data);
    },
  });
}

/**
 * The published catalog (slice 207). The OpenAPI contract doesn't expose the catalog query params, so
 * this fetches the default page and the screen filters client-side via `filterCatalog` — server-side
 * search + facets is a follow-up (requires the API to surface the query params in its OpenAPI doc).
 */
export function useCatalog(): UseQueryResult<CatalogPage> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.catalog('all'),
    queryFn: async () => {
      const res = await client.GET('/catalog/courses');
      return mapCatalogPage(res.data);
    },
  });
}

/** Self-enroll in a course; refreshes the enrollment list on success. The server enroll is idempotent. */
export function useEnroll(): UseMutationResult<unknown, Error, string> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (courseId: string) => {
      const res = await client.POST('/courses/{courseId}/enroll', {
        params: { path: { courseId } },
        body: {},
      });
      if (res.error !== undefined) throw new Error('Enrollment failed');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.enrollments() });
    },
  });
}

export function useProgramCredentials(): UseQueryResult<ProgramCredential[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.programCredentials(),
    queryFn: async () => {
      const res = await client.GET('/me/program-credentials');
      return mapProgramCredentials(res.data);
    },
  });
}

export function useProgramProgress(programId: string): UseQueryResult<ProgramProgressView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.programProgress(programId),
    queryFn: async () => {
      const res = await client.GET('/programs/{id}/progress', {
        params: { path: { id: programId } },
      });
      return mapProgramProgress(res.data);
    },
    enabled: programId.length > 0,
  });
}

export function useCourse(courseId: string): UseQueryResult<CourseSummary> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.course(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{id}', { params: { path: { id: courseId } } });
      return mapCourse(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useCourseLearn(courseId: string): UseQueryResult<CourseCurriculum> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.courseLearn(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/learn', {
        params: { path: { courseId } },
      });
      return mapCurriculum(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useCourseProgress(courseId: string): UseQueryResult<CourseProgressView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.courseProgress(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/progress', {
        params: { path: { courseId } },
      });
      return mapProgress(res.data);
    },
    enabled: courseId.length > 0,
  });
}

// ── Profile / preferences / sessions / locales (slice 210) ──────────────────────────────────────

export interface PreferencesPatch {
  locale?: string;
  timezone?: string;
  notifyEmail?: boolean;
  notifyPush?: boolean;
  notifyInApp?: boolean;
}

export function useProfile(): UseQueryResult<ProfileView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.profile(),
    queryFn: async () => {
      const res = await client.GET('/me/profile');
      return mapProfile(res.data);
    },
  });
}

export function usePreferences(): UseQueryResult<PreferencesView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.preferences(),
    queryFn: async () => {
      const res = await client.GET('/me/preferences');
      return mapPreferences(res.data);
    },
  });
}

export function useUpdatePreferences(): UseMutationResult<unknown, Error, PreferencesPatch> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: PreferencesPatch) => {
      // The OpenAPI contract doesn't type this request body (it emits Record<string, never>), so cast
      // through unknown — openapi-fetch still serializes the real patch at runtime. Backend gap.
      const res = await client.PUT('/me/preferences', {
        body: patch as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Could not save preferences');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.preferences() });
      void queryClient.invalidateQueries({ queryKey: qk.profile() });
    },
  });
}

export function useSessions(): UseQueryResult<SessionView[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.sessions(),
    queryFn: async () => {
      const res = await client.GET('/auth/sessions');
      return mapSessions(res.data);
    },
  });
}

export function useRevokeSession(): UseMutationResult<unknown, Error, string> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const res = await client.DELETE('/auth/sessions/{id}', {
        params: { path: { id: sessionId } },
      });
      if (res.error !== undefined) throw new Error('Could not revoke session');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.sessions() });
    },
  });
}

export function useLocales(): UseQueryResult<LocaleOption[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.locales(),
    queryFn: async () => {
      const res = await client.GET('/locales');
      return mapLocales(res.data);
    },
  });
}

// ── Assessments (slice 211) ─────────────────────────────────────────────────────────────────────

export function useAssessments(courseId: string): UseQueryResult<AssessmentListItem[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.assessments(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/assessments', {
        params: { path: { courseId } },
      });
      return mapAssessmentList(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useAssessmentTake(assessmentId: string): UseQueryResult<TakeView> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.assessmentTake(assessmentId),
    queryFn: async () => {
      const res = await client.GET('/assessments/{id}/take', {
        params: { path: { id: assessmentId } },
      });
      return mapTake(res.data);
    },
    enabled: assessmentId.length > 0,
  });
}

export function useMySubmissions(assessmentId: string): UseQueryResult<SubmissionView[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.submissions(assessmentId),
    queryFn: async () => {
      const res = await client.GET('/assessments/{assessmentId}/submissions/mine', {
        params: { path: { assessmentId } },
      });
      return mapSubmissions(res.data);
    },
    enabled: assessmentId.length > 0,
  });
}

export interface SubmitInput {
  assessmentId: string;
  answers: { questionId: string; response: (number | string)[] }[];
}

export function useSubmitAssessment(): UseMutationResult<unknown, Error, SubmitInput> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ assessmentId, answers }: SubmitInput) => {
      const res = await client.POST('/assessments/{assessmentId}/submissions', {
        params: { path: { assessmentId } },
        // Request body is untyped by the OpenAPI contract — cast through unknown (runtime sends it).
        body: { answers } as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Submission failed');
      return res.data;
    },
    onSuccess: (_data, { assessmentId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.submissions(assessmentId) });
    },
  });
}

// ── Social: ratings, reviews, discussions (slice 212; DMs deferred) ──────────────────────────────

export function useRating(courseId: string): UseQueryResult<RatingSummary> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.rating(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/rating', {
        params: { path: { courseId } },
      });
      return mapRating(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useReviews(courseId: string): UseQueryResult<ReviewView[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.reviews(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/reviews', {
        params: { path: { courseId } },
      });
      return mapReviews(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export interface ReviewInput {
  courseId: string;
  stars: number;
  comment?: string;
}

export function useSubmitReview(): UseMutationResult<unknown, Error, ReviewInput> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ courseId, stars, comment }: ReviewInput) => {
      const res = await client.PUT('/courses/{courseId}/review', {
        params: { path: { courseId } },
        // Request body untyped by the OpenAPI contract — cast through unknown (runtime sends it).
        body: { stars, comment } as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Could not submit review');
      return res.data;
    },
    onSuccess: (_d, { courseId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.reviews(courseId) });
      void queryClient.invalidateQueries({ queryKey: qk.rating(courseId) });
    },
  });
}

export function useThreads(courseId: string): UseQueryResult<ThreadSummary[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.threads(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/threads', {
        params: { path: { courseId } },
      });
      return mapThreads(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useThreadPosts(courseId: string, threadId: string): UseQueryResult<ThreadPost[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.threadPosts(courseId, threadId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/threads/{threadId}/posts', {
        params: { path: { courseId, threadId } },
      });
      return mapPosts(res.data);
    },
    enabled: courseId.length > 0 && threadId.length > 0,
  });
}

export interface PostInput {
  courseId: string;
  threadId: string;
  body: string;
}

export function useCreatePost(): UseMutationResult<unknown, Error, PostInput> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ courseId, threadId, body }: PostInput) => {
      const res = await client.POST('/courses/{courseId}/threads/{threadId}/posts', {
        params: { path: { courseId, threadId } },
        body: { body } as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Could not post reply');
      return res.data;
    },
    onSuccess: (_d, { courseId, threadId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.threadPosts(courseId, threadId) });
    },
  });
}

// ── Live sessions (slice 213) ───────────────────────────────────────────────────────────────────

export function useCourseLiveSessions(courseId: string): UseQueryResult<LiveSessionView[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.liveSessions(courseId),
    queryFn: async () => {
      const res = await client.GET('/courses/{courseId}/live-sessions', {
        params: { path: { courseId }, query: { page: '1', pageSize: '50' } },
      });
      return mapLiveSessions(res.data);
    },
    enabled: courseId.length > 0,
  });
}

export function useLiveSession(sessionId: string): UseQueryResult<LiveSessionView | null> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.liveSession(sessionId),
    queryFn: async () => {
      const res = await client.GET('/live-sessions/{id}', { params: { path: { id: sessionId } } });
      return mapLiveSession(res.data);
    },
    enabled: sessionId.length > 0,
  });
}

export function useJoinLiveSession(): UseMutationResult<JoinCoordinate, Error, string> {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const res = await client.POST('/live-sessions/{id}/join', {
        params: { path: { id: sessionId } },
      });
      if (res.error !== undefined) throw new Error('Could not join the session');
      return mapJoinCoordinate(res.data);
    },
  });
}

// ── Support tickets + consent (slice 215) ───────────────────────────────────────────────────────

export function useSupportTickets(): UseQueryResult<TicketSummary[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.supportTickets(),
    queryFn: async () => {
      const res = await client.GET('/support/tickets/mine');
      return mapTickets(res.data);
    },
  });
}

export function useTicket(ticketId: string): UseQueryResult<TicketDetail | null> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.supportTicket(ticketId),
    queryFn: async () => {
      const res = await client.GET('/support/tickets/{id}', { params: { path: { id: ticketId } } });
      return mapTicketDetail(res.data);
    },
    enabled: ticketId.length > 0,
  });
}

export interface NewTicket {
  subject: string;
  description: string;
  category: string;
}

export function useCreateTicket(): UseMutationResult<unknown, Error, NewTicket> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ticket: NewTicket) => {
      const res = await client.POST('/support/tickets', {
        body: ticket as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Could not open ticket');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.supportTickets() });
    },
  });
}

export interface TicketReplyInput {
  ticketId: string;
  body: string;
}

export function useReplyTicket(): UseMutationResult<unknown, Error, TicketReplyInput> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ ticketId, body }: TicketReplyInput) => {
      const res = await client.POST('/support/tickets/{id}/replies', {
        params: { path: { id: ticketId } },
        body: { body } as unknown as Record<string, never>,
      });
      if (res.error !== undefined) throw new Error('Could not reply');
      return res.data;
    },
    onSuccess: (_d, { ticketId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.supportTicket(ticketId) });
    },
  });
}

export function useConsents(): UseQueryResult<ConsentStatus[]> {
  const client = useApiClient();
  return useQuery({
    queryKey: qk.consents(),
    queryFn: async () => {
      const res = await client.GET('/consents/me');
      return mapConsents(res.data);
    },
  });
}

export function useSetConsent(): UseMutationResult<
  unknown,
  Error,
  { purpose: string; granted: boolean }
> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ purpose, granted }: { purpose: string; granted: boolean }) => {
      const res = granted
        ? await client.POST('/consents', { body: { purpose, granted: true } })
        : await client.POST('/consents/{purpose}/withdraw', { params: { path: { purpose } } });
      if (res.error !== undefined) throw new Error('Could not update consent');
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.consents() });
    },
  });
}
