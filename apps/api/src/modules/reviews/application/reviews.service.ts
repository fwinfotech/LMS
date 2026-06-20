import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import {
  CourseNotFoundError,
  ReviewIneligibleError,
  ReviewModerationForbiddenError,
  ReviewNotFoundError,
  ReviewStateConflictError,
} from '../domain/errors';
import type {
  CourseOwnerLookupPort,
  EligibilityPort,
  OrgReviewSettingsPort,
  RatingReadPort,
  ResponseRecord,
  ReviewPage,
  ReviewRecord,
  ReviewRepository,
} from '../domain/ports';
import type { CourseRatingAggregate, ReviewState } from '../domain/rating-aggregate';
import { computeAggregate } from '../domain/rating-aggregate';
import { Stars } from '../domain/stars';
import {
  ELIGIBILITY_PORT,
  ORG_REVIEW_SETTINGS,
  RATING_READ,
  REVIEW_COURSE_OWNER,
  REVIEW_REPOSITORY,
} from '../reviews.tokens';

export interface ReviewView {
  id: string;
  stars: number;
  comment: string | null;
  state: ReviewState;
  createdAt: string;
  editedAt: string | null;
}

const toView = (r: ReviewRecord): ReviewView => ({
  id: r.id,
  stars: r.stars,
  comment: r.comment,
  state: r.state,
  createdAt: r.createdAt.toISOString(),
  editedAt: r.editedAt ? r.editedAt.toISOString() : null,
});

export interface SubmitReviewResult {
  view: ReviewView;
  created: boolean;
}

/**
 * Reviews & ratings use cases (048, Art. II/III/IV/V). Eligibility-gated submission with at-most-one
 * review per learner (upsert), moderation (report/hide/restore) audited append-only, single instructor
 * response, and the per-course aggregate (average suppressed below the org minimum). No HTTP/SQL here.
 */
@Injectable()
export class ReviewsService {
  constructor(
    @Inject(REVIEW_REPOSITORY) private readonly repo: ReviewRepository,
    @Inject(RATING_READ) private readonly ratings: RatingReadPort,
    @Inject(ELIGIBILITY_PORT) private readonly eligibility: EligibilityPort,
    @Inject(ORG_REVIEW_SETTINGS) private readonly settings: OrgReviewSettingsPort,
    @Inject(REVIEW_COURSE_OWNER) private readonly courses: CourseOwnerLookupPort,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** Submit or update my single review of a course (FR-001/FR-002/FR-003). Idempotent upsert. */
  async submitReview(
    actor: Principal,
    courseId: string,
    input: { stars: number; comment?: string | null },
  ): Promise<SubmitReviewResult> {
    const stars = Stars.of(input.stars).value; // re-assert 1..5 in the domain (INV-2)
    const result = await this.eligibility.check(actor.tenantId, actor.accountId, courseId);
    if (!result.eligible) {
      throw new ReviewIneligibleError(result.reason ?? 'not_enrolled');
    }
    const upsert = await this.repo.upsert({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      learnerId: actor.accountId,
      stars,
      comment: input.comment ?? null,
      now: this.clock.now(),
    });
    return { view: toView(upsert.review), created: upsert.created };
  }

  /** Soft-delete my own review (FR-010). */
  async deleteReview(actor: Principal, courseId: string): Promise<void> {
    const own = await this.repo.findOwn(actor.tenantId, courseId, actor.accountId);
    if (!own || own.deletedAt) throw new ReviewNotFoundError();
    const now = this.clock.now();
    await this.repo.softDelete(actor.tenantId, own.id, now);
    await this.audit.record({
      action: 'review.deleted',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'course_review',
      resourceId: own.id,
      metadata: { courseId },
      occurredAt: now,
    });
  }

  /** Paged, most-recent-first listing; visible-only unless the actor is a moderator asking for hidden. */
  async listReviews(
    actor: Principal,
    courseId: string,
    query: { page?: number; limit?: number; includeHidden?: boolean },
  ): Promise<ReviewPage> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const includeHidden = query.includeHidden === true && (await this.isModerator(actor, courseId));
    return this.repo.list({ tenantId: actor.tenantId, courseId, page, limit, includeHidden });
  }

  /** Per-course aggregate (FR-004). Average suppressed below the org minimum (FR-017, INV-5). */
  async getRating(tenantId: string, courseId: string): Promise<CourseRatingAggregate> {
    const [tally, min] = await Promise.all([
      this.ratings.tally(tenantId, courseId),
      this.settings.minForAverage(tenantId),
    ]);
    return computeAggregate(tally, min);
  }

  /** Any member of the same org may report a review (FR-008). */
  async reportReview(actor: Principal, reviewId: string, reason: string): Promise<{ id: string }> {
    const review = await this.repo.findById(actor.tenantId, reviewId);
    if (!review) throw new ReviewNotFoundError();
    const id = this.ids.uuid();
    await this.repo.createReport({
      id,
      tenantId: actor.tenantId,
      reviewId,
      reporterId: actor.accountId,
      reason,
    });
    return { id };
  }

  /** Hide a review (moderator only) — stops it counting, retains content, audited (FR-009/FR-014). */
  async hideReview(actor: Principal, reviewId: string): Promise<ReviewView> {
    return this.transition(actor, reviewId, 'hidden');
  }

  /** Restore a hidden review (moderator only) — counts again, audited (FR-009/FR-014). */
  async restoreReview(actor: Principal, reviewId: string): Promise<ReviewView> {
    return this.transition(actor, reviewId, 'visible');
  }

  private async transition(
    actor: Principal,
    reviewId: string,
    target: ReviewState,
  ): Promise<ReviewView> {
    const review = await this.repo.findById(actor.tenantId, reviewId);
    if (!review || review.deletedAt) throw new ReviewNotFoundError();
    await this.assertModerator(actor, review.courseId);
    if (review.state === target) {
      throw new ReviewStateConflictError(target);
    }
    const now = this.clock.now();
    await this.repo.setState(actor.tenantId, reviewId, target, now);
    await this.audit.record({
      action: target === 'hidden' ? 'review.hidden' : 'review.restored',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'course_review',
      resourceId: reviewId,
      metadata: { courseId: review.courseId },
      occurredAt: now,
    });
    return toView({ ...review, state: target });
  }

  /** Post the single moderator response attached to a review (FR-011, INV-3). At most one. */
  async respondToReview(actor: Principal, reviewId: string, body: string): Promise<ResponseRecord> {
    const review = await this.repo.findById(actor.tenantId, reviewId);
    if (!review || review.deletedAt) throw new ReviewNotFoundError();
    await this.assertModerator(actor, review.courseId); // refuses a learner posing as instructor (SC-007)
    return this.repo.createResponse({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      reviewId,
      responderId: actor.accountId,
      body,
    });
  }

  /** Moderator = owning instructor of the course, or an org-admin (via PolicyService). */
  private async assertModerator(actor: Principal, courseId: string): Promise<void> {
    if (!(await this.isModerator(actor, courseId))) {
      throw new ReviewModerationForbiddenError();
    }
  }

  private async isModerator(actor: Principal, courseId: string): Promise<boolean> {
    const ownerId = await this.courses.ownerOf(actor.tenantId, courseId);
    if (ownerId === null) throw new CourseNotFoundError();
    return this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId });
  }
}
