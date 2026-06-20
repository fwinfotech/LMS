import type { CourseRatingAggregate, RatingTally, ReviewState } from './rating-aggregate';

/** A persisted review row (snapshot). */
export interface ReviewRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly learnerId: string;
  readonly stars: number;
  readonly comment: string | null;
  readonly state: ReviewState;
  readonly editedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

/** A moderator response attached to a review. */
export interface ResponseRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly reviewId: string;
  readonly responderId: string;
  readonly body: string;
  readonly createdAt: Date;
}

/** A review plus its single optional response, for listing. */
export interface ReviewWithResponse extends ReviewRecord {
  readonly response: ResponseRecord | null;
}

export interface ReviewPage {
  readonly items: readonly ReviewWithResponse[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
}

export interface UpsertReviewInput {
  readonly id: string;
  readonly tenantId: string;
  readonly courseId: string;
  readonly learnerId: string;
  readonly stars: number;
  readonly comment: string | null;
  readonly now: Date;
}

export interface UpsertReviewResult {
  readonly review: ReviewRecord;
  /** True when this call created the first review (emit `CourseReviewed`), false on update. */
  readonly created: boolean;
}

export interface ListReviewsQuery {
  readonly tenantId: string;
  readonly courseId: string;
  readonly page: number;
  readonly limit: number;
  /** When true (moderator), hidden reviews are included; soft-deleted are always excluded. */
  readonly includeHidden: boolean;
}

/** Persistence port for reviews/reports/responses (all tenant-scoped). */
export interface ReviewRepository {
  /** Upsert on (tenant, course, learner): create first, else update star/comment + stamp editedAt. */
  upsert(input: UpsertReviewInput): Promise<UpsertReviewResult>;
  findById(tenantId: string, reviewId: string): Promise<ReviewRecord | null>;
  findOwn(tenantId: string, courseId: string, learnerId: string): Promise<ReviewRecord | null>;
  /** Soft-delete the author's own review (sets deletedAt). */
  softDelete(tenantId: string, reviewId: string, now: Date): Promise<void>;
  /** Flip state (hide/restore). */
  setState(tenantId: string, reviewId: string, state: ReviewState, now: Date): Promise<void>;
  list(query: ListReviewsQuery): Promise<ReviewPage>;
  createReport(input: {
    id: string;
    tenantId: string;
    reviewId: string;
    reporterId: string;
    reason: string;
  }): Promise<void>;
  /** Create the single response; throws ResponseAlreadyExistsError on the unique conflict (INV-3). */
  createResponse(input: {
    id: string;
    tenantId: string;
    reviewId: string;
    responderId: string;
    body: string;
  }): Promise<ResponseRecord>;
}

/** Read port for the rating tally — tenant-scoped GROUP BY over counting (visible, non-deleted) rows. */
export interface RatingReadPort {
  tally(tenantId: string, courseId: string): Promise<RatingTally>;
}

/** Resolves a course's owning instructor for moderator authority — null when the course is not in-org. */
export interface CourseOwnerLookupPort {
  ownerOf(tenantId: string, courseId: string): Promise<string | null>;
}

/** Eligibility port (FR-003): wraps enrollment + optional completion gate. */
export interface EligibilityPort {
  /** Resolve eligibility; returns null when eligible, else the specific refusal reason. */
  check(tenantId: string, learnerId: string, courseId: string): Promise<EligibilityResult>;
}

export interface EligibilityResult {
  readonly eligible: boolean;
  readonly reason: 'not_enrolled' | 'completion_required' | 'course_not_in_org' | null;
}

/** Per-org review settings (FR-003/FR-017) read from OrganizationPolicySetting. */
export interface OrgReviewSettingsPort {
  requiresCompletion(tenantId: string): Promise<boolean>;
  minForAverage(tenantId: string): Promise<number>;
}

/**
 * Supplies 014 (catalog) with a per-course aggregate for cards/detail (FR-005). Average suppressed
 * below the org minimum; no cross-organization exposure.
 */
export interface RatingProjectionPort {
  forCourse(tenantId: string, courseId: string): Promise<CourseRatingAggregate>;
}

/** The per-course rating signal for one course (FR-006), neutral (absent) when below min / unrated. */
export interface RatingSignal {
  readonly courseId: string;
  /** Average rating, or null when the course is unrated or below the org minimum (neutral, not zero). */
  readonly average: number | null;
  readonly count: number;
}

/**
 * Supplies 047 (search ranking) with the per-course rating *signal* (FR-006). This feature owns only
 * the signal; 047 owns the blend against relevance and recency.
 */
export interface RatingSignalPort {
  forCourse(tenantId: string, courseId: string): Promise<RatingSignal>;
}
