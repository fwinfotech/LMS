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
    // The API returns a bare array (see the OpenAPI contract and the mobile client); the web screens
    // read `{ items }`, so wrap it here rather than at every call site.
    queryFn: async () => ({
      items: await json<EnrollmentView[]>(apiFetch, '/v1/me/enrollments'),
    }),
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

// --- Help center, support tickets, onboarding & feedback (054) ---
//
// These hooks surface the 054 member-facing backend (apps/api/src/modules/support). Every route is
// signed-in-members-only behind JwtAuthGuard (FR-015); the help reads return only published content in
// the resolved locale with `en` fallback, tickets are strictly requester-scoped (a member sees only
// their OWN — FR-006/SC-003), the onboarding checklist's done-state is DERIVED server-side from already-
// recorded signals (the client cannot mark a step done — INV-5). View shapes mirror the service
// contracts (`HelpSearchResult`, `HelpArticleView`, `MyTicketRow`, `TicketRecord`, `OnboardingChecklist`).

/** A help-center category row, tenant-scoped + ordered (054 GET /help/categories). */
export interface HelpCategory {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
}
/** A search/list hit — locale-resolved + published-filtered server-side (054 GET /help/articles). */
export interface HelpSearchResult {
  articleId: string;
  slug: string;
  categoryId: string;
  title: string;
  snippet: string;
  locale: 'en' | 'hi';
}
/** A fully-read published article in the resolved locale (054 GET /help/articles/{idOrSlug}). */
export interface HelpArticleView {
  id: string;
  slug: string;
  categoryId: string;
  title: string;
  body: string;
  locale: 'en' | 'hi';
}
/** One curated, ordered FAQ entry in the resolved locale (054 GET /help/faqs). */
export interface FaqView {
  id: string;
  question: string;
  answer: string;
  sortOrder: number;
}

/** Tenant-scoped help categories for the browse rail (054). */
export const useHelpCategories = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['help-categories', session?.accountId],
    queryFn: () => json<HelpCategory[]>(apiFetch, '/v1/help/categories'),
    enabled: session !== null,
  });
};

/**
 * Keyword + category help-article search (054 GET /help/articles). An empty `q` lists; the server caps
 * page size. Cache-keyed on the full param set; previous page kept while the next loads.
 */
export const useHelpArticles = (q: string, categoryId?: string) => {
  const { apiFetch, session } = useAuth();
  const sp = new URLSearchParams();
  if (q.trim().length > 0) sp.set('q', q.trim());
  if (categoryId !== undefined && categoryId.length > 0) sp.set('categoryId', categoryId);
  const qs = sp.toString();
  return useQuery({
    queryKey: ['help-articles', q.trim(), categoryId ?? ''],
    queryFn: () =>
      json<HelpSearchResult[]>(apiFetch, `/v1/help/articles${qs.length > 0 ? `?${qs}` : ''}`),
    enabled: session !== null,
    placeholderData: (prev) => prev,
  });
};

/** Read one published article by id or slug (054 GET /help/articles/{idOrSlug}); 404 → not found. */
export const useHelpArticle = (idOrSlug: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['help-article', idOrSlug],
    queryFn: () =>
      json<HelpArticleView>(apiFetch, `/v1/help/articles/${encodeURIComponent(idOrSlug)}`),
    enabled: idOrSlug.length > 0,
    retry: false,
  });
};

/** Curated, ordered FAQ entries in the resolved locale (054 GET /help/faqs). */
export const useFaqs = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['help-faqs', session?.accountId],
    queryFn: () => json<FaqView[]>(apiFetch, '/v1/help/faqs'),
    enabled: session !== null,
  });
};

export const TICKET_CATEGORIES = ['account', 'billing', 'content', 'technical', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export type TicketStatus = 'new' | 'open' | 'pending' | 'resolved' | 'closed';

/** A row in the requester's "my tickets" list (054 GET /support/tickets/mine — MyTicketRow). */
export interface MyTicketRow {
  id: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  lastActivityAt: string;
}
/** The full ticket record (054 — TicketRecord). */
export interface TicketRecord {
  id: string;
  tenantId: string;
  requesterId: string;
  subject: string;
  description: string;
  category: TicketCategory;
  status: TicketStatus;
  assigneeId: string | null;
  openedAt: string;
  lastActivityAt: string;
}
/** One reply in a ticket thread — requester or staff authored (054 — TicketReplyRecord). */
export interface TicketReply {
  id: string;
  tenantId: string;
  ticketId: string;
  authorId: string;
  authorRole: 'requester' | 'staff';
  body: string;
  createdAt: string;
}
/** A ticket + its chronological reply thread (054 GET /support/tickets/{id}). */
export interface TicketThread {
  ticket: TicketRecord;
  replies: TicketReply[];
}
export interface OpenTicketInput {
  subject: string;
  description: string;
  category: TicketCategory;
}

/**
 * The requester's OWN tickets only — never another member's or org's (054 GET /support/tickets/mine,
 * FR-006/SC-003). Optional status filter; cache-keyed per (account, status).
 */
export const useMyTickets = (status?: TicketStatus) => {
  const { apiFetch, session } = useAuth();
  const qs = status !== undefined ? `?status=${status}` : '';
  return useQuery({
    queryKey: ['my-tickets', session?.accountId, status ?? ''],
    queryFn: () => json<MyTicketRow[]>(apiFetch, `/v1/support/tickets/mine${qs}`),
    enabled: session !== null,
  });
};

/**
 * Read one ticket thread the member owns (054 GET /support/tickets/{id}). A member may read only a
 * ticket they opened (403 otherwise); retries suppressed so a forbidden/not-found surfaces immediately.
 */
export const useTicketThread = (ticketId: string) => {
  const { apiFetch } = useAuth();
  return useQuery({
    queryKey: ['ticket-thread', ticketId],
    queryFn: () => json<TicketThread>(apiFetch, `/v1/support/tickets/${ticketId}`),
    enabled: ticketId.length > 0,
    retry: false,
  });
};

/** Open a new ticket owned by the requester (054 POST /support/tickets). Invalidates the mine list. */
export const useOpenTicket = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OpenTicketInput) =>
      json<TicketRecord>(apiFetch, '/v1/support/tickets', post(input)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['my-tickets'] });
    },
  });
};

/**
 * Reply on a ticket the member owns (054 POST /support/tickets/{id}/replies). A requester reply on a
 * resolved ticket re-opens it server-side, so both the thread and the mine list are invalidated.
 */
export const useReplyToTicket = (ticketId: string) => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) =>
      json<TicketReply>(apiFetch, `/v1/support/tickets/${ticketId}/replies`, post({ body })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ticket-thread', ticketId] });
      void qc.invalidateQueries({ queryKey: ['my-tickets'] });
    },
  });
};

/** One onboarding step with its server-derived completion flag (054 — OnboardingStep). */
export interface OnboardingStep {
  key: 'complete_profile' | 'enroll_in_course' | 'start_first_lesson';
  done: boolean;
}
/** The computed-on-read onboarding checklist (054 GET /onboarding/checklist — OnboardingChecklist). */
export interface OnboardingChecklist {
  steps: OnboardingStep[];
  complete: boolean;
  dismissed: boolean;
}

/** The fixed-default onboarding checklist, done-state derived server-side (054 GET /onboarding/checklist). */
export const useOnboardingChecklist = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['onboarding-checklist', session?.accountId],
    queryFn: () => json<OnboardingChecklist>(apiFetch, '/v1/onboarding/checklist'),
    enabled: session !== null,
  });
};

/** Dismiss the onboarding checklist — allowed only once complete (054 POST /onboarding/checklist/dismiss). */
export const useDismissOnboarding = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch('/v1/onboarding/checklist/dismiss', post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['onboarding-checklist'] });
    },
  });
};

export const FEEDBACK_KINDS = ['suggestion', 'praise', 'complaint'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** Fire-and-forget feedback submission for any signed-in member (054 POST /feedback). */
export const useSubmitFeedback = () => {
  const { apiFetch } = useAuth();
  return useMutation({
    mutationFn: (input: { kind: FeedbackKind; message: string }) =>
      json<{ id: string; kind: FeedbackKind; createdAt: string }>(
        apiFetch,
        '/v1/feedback',
        post(input),
      ),
  });
};

// --- In-app notification center + preferences (021 + 033) ---
//
// These hooks surface the member-facing notifications backend. The recipient is always the authenticated
// principal — every route is owner+tenant scoped server-side with NO recipient path/query param (Art.
// IV/V), so there is nothing to pass. The 021 center: list (newest-first, capped at 100), unread count,
// mark-one-read, mark-all-read; mark-read is a 204 no-op for a foreign/already-read id. The 033
// preferences: a per-category × per-contact-channel matrix where REQUIRED categories are always-on and
// non-mutable (the PUT returns 409 on a required-category mutation, so the UI must never attempt one).
// View shapes mirror the service contracts (`listMine` rows, `unreadCount`, `getMatrix` PreferenceMatrixRow).

/** One in-app notification, newest-first (021 GET /v1/notifications). */
export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

/** The four always-on required categories (033 REQUIRED_CATEGORIES — non-mutable, INV-3). */
export const REQUIRED_NOTIFICATION_CATEGORIES = [
  'security_account',
  'certificates_grades',
  'enrollment_deadlines',
  'announcements',
] as const;
/** The optional, mutable categories (033 OPTIONAL_CATEGORIES). */
export const OPTIONAL_NOTIFICATION_CATEGORIES = ['badges', 'social', 'promotional'] as const;
export type NotificationCategory =
  | (typeof REQUIRED_NOTIFICATION_CATEGORIES)[number]
  | (typeof OPTIONAL_NOTIFICATION_CATEGORIES)[number];
/** The mutable contact channels the preferences PUT accepts — in_app is always-on (033 CONTACT_CHANNELS). */
export const NOTIFICATION_CHANNELS = ['email', 'push'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** One cell of the preference matrix (033 GET /v1/notifications/preferences — PreferenceMatrixRow). */
export interface PreferenceMatrixRow {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
  required: boolean;
}
/** A single optional pair to mute/unmute (033 PUT — required pairs are rejected with 409). */
export interface PreferenceUpdate {
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
}

const NOTIFICATIONS_KEY = ['notifications'] as const;
const UNREAD_COUNT_KEY = ['notifications', 'unread-count'] as const;
const PREFERENCES_KEY = ['notification-preferences'] as const;

/** The recipient's notifications, newest-first (021 GET /v1/notifications). `unreadOnly` filters server-side. */
export const useNotifications = (unreadOnly = false) => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: [...NOTIFICATIONS_KEY, session?.accountId, unreadOnly] as const,
    queryFn: () =>
      json<NotificationView[]>(apiFetch, `/v1/notifications${unreadOnly ? '?unread=true' : ''}`),
    enabled: session !== null,
  });
};

/** The recipient's unread count for the bell badge (021 GET /v1/notifications/unread-count). */
export const useUnreadCount = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: [...UNREAD_COUNT_KEY, session?.accountId] as const,
    queryFn: () => json<{ count: number }>(apiFetch, '/v1/notifications/unread-count'),
    enabled: session !== null,
  });
};

/** Which merged products the signed-in user can access (derived from their identity links, 071-082). */
export interface ProductAccess {
  conferencing: boolean;
  workspace: boolean;
}

/** Gates the shell's Meetings/Workspace pillars on a real signal (the user's links) — see nav.tsx. */
export const useProductAccess = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: ['identity-access', session?.accountId] as const,
    queryFn: () => json<ProductAccess>(apiFetch, '/v1/identity/access'),
    enabled: session !== null,
  });
};

/** Invalidate both the list and the unread-count after any read mutation (021). */
const invalidateNotifications = (qc: ReturnType<typeof useQueryClient>): void => {
  void qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
  void qc.invalidateQueries({ queryKey: UNREAD_COUNT_KEY });
};

/**
 * Mark one notification read (021 POST /v1/notifications/:id/read — 204). Owner-scoped + idempotent
 * server-side; a foreign/already-read id is a silent no-op. Invalidates the list + unread count.
 */
export const useMarkNotificationRead = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/v1/notifications/${id}/read`, post()),
    onSuccess: () => invalidateNotifications(qc),
  });
};

/** Mark every unread notification read in one action (021 POST /v1/notifications/read-all — 204). */
export const useMarkAllNotificationsRead = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch('/v1/notifications/read-all', post()),
    onSuccess: () => invalidateNotifications(qc),
  });
};

/** The recipient's preference matrix (033 GET /v1/notifications/preferences). */
export const useNotificationPreferences = () => {
  const { apiFetch, session } = useAuth();
  return useQuery({
    queryKey: [...PREFERENCES_KEY, session?.accountId] as const,
    queryFn: () =>
      json<{ items: PreferenceMatrixRow[] }>(apiFetch, '/v1/notifications/preferences'),
    enabled: session !== null,
  });
};

/**
 * Mute/unmute OPTIONAL category × contact-channel pairs (033 PUT /v1/notifications/preferences — 204).
 * The caller must never include a required category (the server returns 409); invalidates the matrix.
 */
export const useUpdateNotificationPreferences = () => {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: PreferenceUpdate[]) =>
      apiFetch('/v1/notifications/preferences', put({ items })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PREFERENCES_KEY });
    },
  });
};
