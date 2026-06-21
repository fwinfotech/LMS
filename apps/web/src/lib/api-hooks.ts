import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiFetch } from './api';
import { useAuth } from './auth';

/** Fetch JSON and unwrap the { data, meta } envelope (Art. X). */
const json = async <T>(apiFetch: ApiFetch, path: string, init?: RequestInit): Promise<T> => {
  const res = await apiFetch(path, init);
  const body = (await res.json()) as { data: T };
  return body.data;
};

const post = (payload?: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
});

const put = (payload?: unknown): RequestInit => ({
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
});

const del = (): RequestInit => ({ method: 'DELETE' });

export interface CatalogCourse {
  id: string;
  title: string;
  description: string;
}
export interface EnrollmentView {
  id: string;
  courseId: string;
  status: string;
}
export interface CourseProgress {
  percentage: number;
  completedLessons?: number;
  totalLessons?: number;
}
export interface CertificateView {
  id: string;
  courseId: string;
  serial: string;
  status: 'issued' | 'revoked';
  issuedAt: string;
}

export const useCatalog = (q: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['catalog', q],
    queryFn: () =>
      json<{ items: CatalogCourse[] }>(apiFetch, `/v1/catalog/courses?q=${encodeURIComponent(q)}`),
  });
};

// --- Faceted + ranked catalog discovery (047) ---

/** One facet option with its live count for the current query (047 FacetOption). */
export interface FacetOption {
  value: string;
  count: number;
}
/** Per-facet live counts for the current query (047 FacetCounts). */
export interface FacetCounts {
  level: FacetOption[];
  language: FacetOption[];
  priceBand: FacetOption[];
  category: FacetOption[];
}
/** A ranked catalog result row (047 CatalogCourseView). Facet/rating fields are additive. */
export interface CatalogResult {
  id: string;
  slug: string;
  title: string;
  description: string;
  publishedAt: string | null;
  level?: string;
  language?: string;
  category?: string;
  priceBand?: string;
  ratingAvg?: number | null;
  ratingCount?: number;
}
/** A page of ranked results plus optional facet counts (047 CatalogPageView). */
export interface CatalogPage {
  items: CatalogResult[];
  total: number;
  page: number;
  limit: number;
  facets?: FacetCounts;
}
/** The four 047 facet dimensions (FR-003). */
export type FacetKey = 'level' | 'language' | 'priceBand' | 'category';
/** Active facet selections + keyword + page; server state lives only in the query cache (Art. XVI). */
export interface CatalogSearchParams {
  q: string;
  level?: string;
  language?: string;
  priceBand?: string;
  category?: string;
  page: number;
  limit: number;
}

/** Build the `/v1/catalog/courses` query string, omitting empty facets (FR-004 — facets=true for counts). */
const buildCatalogQuery = (p: CatalogSearchParams): string => {
  const sp = new URLSearchParams();
  if (p.q.length > 0) sp.set('q', p.q);
  if (p.level !== undefined && p.level.length > 0) sp.set('level', p.level);
  if (p.language !== undefined && p.language.length > 0) sp.set('language', p.language);
  if (p.priceBand !== undefined && p.priceBand.length > 0) sp.set('priceBand', p.priceBand);
  if (p.category !== undefined && p.category.length > 0) sp.set('category', p.category);
  sp.set('facets', 'true');
  sp.set('page', String(p.page));
  sp.set('limit', String(p.limit));
  return sp.toString();
};

/** 047 — ranked, faceted catalog search. Asks for live facet counts; cache-keyed on the full param set. */
export const useCatalogSearch = (params: CatalogSearchParams) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: [
      'catalog-search',
      params.q,
      params.level ?? '',
      params.language ?? '',
      params.priceBand ?? '',
      params.category ?? '',
      params.page,
      params.limit,
    ],
    queryFn: () => json<CatalogPage>(apiFetch, `/v1/catalog/courses?${buildCatalogQuery(params)}`),
    placeholderData: (prev) => prev,
  });
};

/** 047 — typeahead suggestions (FR-005). Disabled below the server's 2-char floor; debounce upstream. */
export const useSuggest = (q: string, minChars = 2) => {
  const { apiFetch } = useAuth();
  const trimmed = q.trim();
  return useQuery({
    queryKey: ['catalog-suggest', trimmed],
    queryFn: () =>
      json<{ suggestions: string[] }>(
        apiFetch,
        `/v1/catalog/suggest?q=${encodeURIComponent(trimmed)}`,
      ),
    enabled: trimmed.length >= minChars,
  });
};

export const useMyEnrollments = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['enrollments', session?.accountId],
    queryFn: () => json<{ items: EnrollmentView[] }>(apiFetch, '/v1/me/enrollments'),
    enabled: session !== null,
  });
};

export const useEnroll = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) =>
      json<EnrollmentView>(apiFetch, `/v1/courses/${courseId}/enroll`, post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['enrollments'] });
    },
  });
};

export const useCourseProgress = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['progress', courseId],
    queryFn: () => json<CourseProgress>(apiFetch, `/v1/courses/${courseId}/progress`),
  });
};

export interface AssessmentListItem {
  id: string;
  title: string;
  questionCount: number;
  dueAt?: string | null;
  timeLimitMinutes?: number | null;
}
export interface TakeQuestion {
  id: string;
  position: number;
  type: string;
  prompt: string;
  options: string[];
  points: number;
}
export interface AssessmentTake {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  closed: boolean;
  questions: TakeQuestion[];
}
export interface AnswerEntry {
  questionId: string;
  response: (number | string)[];
}

export const useCourseAssessments = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['assessments', courseId],
    queryFn: () => json<AssessmentListItem[]>(apiFetch, `/v1/courses/${courseId}/assessments`),
    enabled: courseId.length > 0,
  });
};

export const useAssessmentTake = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['assessment-take', assessmentId],
    queryFn: () => json<AssessmentTake>(apiFetch, `/v1/assessments/${assessmentId}/take`),
    enabled: assessmentId.length > 0,
  });
};

export const useSubmitAssessment = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answers: AnswerEntry[]) =>
      json<{ id: string; status: string }>(
        apiFetch,
        `/v1/assessments/${assessmentId}/submissions`,
        post({ answers }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['assessment-take', assessmentId] });
    },
  });
};

export interface SubmissionView {
  id: string;
  assessmentId: string;
  attemptNumber: number;
  status: string;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  submittedAt: string;
}

export const useAssessmentSubmissions = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['submissions', assessmentId],
    queryFn: () => json<SubmissionView[]>(apiFetch, `/v1/assessments/${assessmentId}/submissions`),
    enabled: assessmentId.length > 0,
  });
};

export const useGradeSubmission = (assessmentId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['submissions', assessmentId] });
  return {
    auto: useMutation({
      mutationFn: (submissionId: string) =>
        json<SubmissionView>(apiFetch, `/v1/grading/submissions/${submissionId}/auto`, post()),
      onSuccess: invalidate,
    }),
    manual: useMutation({
      mutationFn: (vars: { submissionId: string; score: number; feedback?: string }) =>
        json<SubmissionView>(
          apiFetch,
          `/v1/grading/submissions/${vars.submissionId}/grade`,
          post({ score: vars.score, feedback: vars.feedback }),
        ),
      onSuccess: invalidate,
    }),
  };
};

export interface LearnerLesson {
  id: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  available: boolean;
  reason: 'available' | 'not_released' | 'locked';
}
export interface LearnerCurriculum {
  courseId: string;
  sections: { sectionId: string; title: string; position: number; lessons: LearnerLesson[] }[];
}

export const useCourseCurriculum = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['curriculum', courseId],
    queryFn: () => json<LearnerCurriculum>(apiFetch, `/v1/courses/${courseId}/learn`),
    enabled: courseId.length > 0,
  });
};

export const useMyCertificates = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['certificates', session?.accountId],
    queryFn: () => json<CertificateView[]>(apiFetch, '/v1/me/certificates'),
    enabled: session !== null,
  });
};

export const useCompleteLesson = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lessonId: string) =>
      json<unknown>(apiFetch, `/v1/courses/${courseId}/lessons/${lessonId}/complete`, post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['progress', courseId] });
    },
  });
};

// --- Course ratings & reviews (048) ---

export interface RatingAggregate {
  average: number | null;
  count: number;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}
export interface ReviewResponseView {
  id: string;
  responderId: string;
  body: string;
  createdAt: string;
}
export interface ReviewListItem {
  id: string;
  stars: number;
  comment: string | null;
  state: 'visible' | 'hidden';
  learnerId: string;
  createdAt: string;
  editedAt: string | null;
  response: ReviewResponseView | null;
}
export interface ReviewPage {
  items: ReviewListItem[];
  total: number;
  page: number;
  limit: number;
}

export const useCourseRating = (courseId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['course-rating', courseId],
    queryFn: () => json<RatingAggregate>(apiFetch, `/v1/courses/${courseId}/rating`),
    enabled: courseId.length > 0,
  });
};

export const useCourseReviews = (courseId: string, includeHidden = false) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['course-reviews', courseId, includeHidden],
    queryFn: () =>
      json<ReviewPage>(
        apiFetch,
        `/v1/courses/${courseId}/reviews?includeHidden=${includeHidden ? 'true' : 'false'}`,
      ),
    enabled: courseId.length > 0,
  });
};

/** Invalidate both the rating aggregate and the review list after any write (FR-004). */
const invalidateReviews = (qc: ReturnType<typeof useQueryClient>, courseId: string): void => {
  void qc.invalidateQueries({ queryKey: ['course-rating', courseId] });
  void qc.invalidateQueries({ queryKey: ['course-reviews', courseId] });
};

export const useSubmitReview = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { stars: number; comment?: string }) =>
      json<ReviewListItem>(apiFetch, `/v1/courses/${courseId}/review`, put(input)),
    onSuccess: () => invalidateReviews(qc, courseId),
  });
};

export const useDeleteReview = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch(`/v1/courses/${courseId}/review`, del()),
    onSuccess: () => invalidateReviews(qc, courseId),
  });
};

export const useReportReview = () => {
  const { apiFetch } = useAuth();
  return useMutation({
    mutationFn: (input: { reviewId: string; reason: string }) =>
      json<{ id: string }>(
        apiFetch,
        `/v1/reviews/${input.reviewId}/report`,
        post({ reason: input.reason }),
      ),
  });
};

export const useModerateReview = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { reviewId: string; action: 'hide' | 'restore' }) =>
      json<ReviewListItem>(apiFetch, `/v1/reviews/${input.reviewId}/${input.action}`, post()),
    onSuccess: () => invalidateReviews(qc, courseId),
  });
};

export const useRespondToReview = (courseId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { reviewId: string; body: string }) =>
      json<ReviewResponseView>(
        apiFetch,
        `/v1/reviews/${input.reviewId}/response`,
        post({ body: input.body }),
      ),
    onSuccess: () => invalidateReviews(qc, courseId),
  });
};

// --- Multi-course programs / learning paths (051) ---
//
// The 051 backend exposes the learner-facing program surface: enroll (POST /programs/{id}/enroll),
// read own composed progress (GET /programs/{id}/progress), the latched program-completion credentials
// (GET /me/program-credentials), and public credential verification. A paginated program catalog/detail
// read-model is deferred in 051 (owned by the catalog feature consuming `ProgramPublished`); until it
// ships, the UI composes the learner's programs from the enrolment/progress/credential endpoints that
// do exist. These view shapes mirror the service contracts (`ProgramView`, `ProgramProgress`) verbatim.

/** A program member course in program order, with its required flag (051 ProgramView.members). */
export interface ProgramMemberView {
  courseId: string;
  position: number;
  required: boolean;
}
/** A published program with its ordered member set (051 ProgramView). */
export interface ProgramView {
  id: string;
  title: string;
  description: string;
  lifecycleState: string;
  ownerId: string;
  publishedAt: string | null;
  members: ProgramMemberView[];
}
/** A learner's program enrolment (051 ProgramEnrollmentView). */
export interface ProgramEnrollmentView {
  id: string;
  programId: string;
  status: string;
  enrolledAt: string;
}
/**
 * The learner's composed program standing (051 ProgramProgress). `percentage` never exceeds 100 and
 * reflects the *current* required member set; `nextCourseId` is the lowest-position member that is
 * unlocked (all prerequisites met) but not yet complete, or `null` when none remain.
 */
export interface ProgramProgressView {
  percentage: number;
  completedRequired: number;
  totalRequired: number;
  nextCourseId: string | null;
  earnedCompetencyIds: string[];
}
/** An issued, latched program-completion credential (051 GET /me/program-credentials). */
export interface ProgramCredentialView {
  id: string;
  programId: string;
  serial: string;
  issuedAt: string;
}

/**
 * The learner's earned program credentials, issued-desc (051 GET /me/program-credentials). This is the
 * only authenticated learner read that lists programs by id, so it anchors the "my programs" surface.
 */
export const useMyProgramCredentials = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['program-credentials', session?.accountId],
    queryFn: () => json<ProgramCredentialView[]>(apiFetch, '/v1/me/program-credentials'),
    enabled: session !== null,
  });
};

/**
 * The learner's composed standing in one program (051 GET /programs/{id}/progress). Requires an active
 * enrolment server-side (403 otherwise); retries are suppressed so a not-enrolled program surfaces its
 * empty/enroll state immediately rather than after retry back-off.
 */
export const useProgramProgress = (programId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['program-progress', programId],
    queryFn: () => json<ProgramProgressView>(apiFetch, `/v1/programs/${programId}/progress`),
    enabled: programId.length > 0,
    retry: false,
  });
};

/**
 * Enroll the learner in a program (051 POST /programs/{id}/enroll). Idempotent server-side — re-enrolling
 * returns the same active enrolment. On success, lazily-granted member access and the learner's standing
 * may change, so the program's progress is invalidated to recompose on read.
 */
export const useEnrollProgram = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (programId: string) =>
      json<ProgramEnrollmentView>(apiFetch, `/v1/programs/${programId}/enroll`, post()),
    onSuccess: (enrollment) => {
      void qc.invalidateQueries({ queryKey: ['program-progress', enrollment.programId] });
    },
  });
};
