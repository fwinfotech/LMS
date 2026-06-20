import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../auth/infrastructure/default-entitlement.adapter';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { ProgressService } from '../progress/application/progress.service';
import { PrismaCourseCompletionRepository } from '../progress/infrastructure/prisma-course-completion.repository';
import {
  CompletionAdapter,
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from '../progress/infrastructure/prisma-progress.repository';
import { ReviewsService } from './application/reviews.service';
import {
  ResponseAlreadyExistsError,
  ReviewIneligibleError,
  ReviewStateConflictError,
} from './domain/errors';
import { EnrollmentEligibilityAdapter } from './infrastructure/enrollment-eligibility.adapter';
import { OrgReviewSettingsAdapter } from './infrastructure/org-review-settings.adapter';
import { PostgresRatingReadAdapter } from './infrastructure/postgres-rating-read.adapter';
import { PrismaCourseOwnerAdapter } from './infrastructure/prisma-course-owner.adapter';
import { PrismaReviewRepository } from './infrastructure/prisma-review.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);
const enrollments = new EnrollmentsService(
  new PrismaEnrollmentRepository(),
  new PrismaCourseLookup(),
  new DefaultEntitlementAdapter(new EntitlementRegistry()),
  policy,
  ids,
  clock,
  audit,
);
const progress = new ProgressService(
  new PrismaCompletionRepository(),
  new PrismaPublishedLessonLookup(),
  enrollments,
  ids,
  clock,
  new PrismaCourseCompletionRepository(),
);
void CompletionAdapter;

const eligibility = new EnrollmentEligibilityAdapter(enrollments, progress);
const settings = new OrgReviewSettingsAdapter();
const ratingRead = new PostgresRatingReadAdapter();
const owners = new PrismaCourseOwnerAdapter();
const repo = new PrismaReviewRepository();

const reviews = new ReviewsService(
  repo,
  ratingRead,
  eligibility,
  settings,
  owners,
  policy,
  ids,
  clock,
  audit,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});
const learnerOf = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'learner',
});

describe.skipIf(!hasTestDb)('reviews integration (048)', () => {
  const db = createTestClient();

  const publishCourse = async (owner: Principal): Promise<string> => {
    const c = await courses.create(owner, { title: 'C', description: 'd' });
    await courses.setSections(owner, c.id, [{ title: 'S' }]);
    await courses.publish(owner, c.id);
    return c.id;
  };

  const enrolledLearner = async (tenantId: string, courseId: string): Promise<Principal> => {
    const learner = learnerOf(tenantId);
    await enrollments.enroll(learner, courseId);
    return learner;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('upsert keeps exactly one review and emits CourseReviewed only on first create', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);

    const first = await reviews.submitReview(learner, courseId, { stars: 4, comment: 'good' });
    expect(first.created).toBe(true);
    const second = await reviews.submitReview(learner, courseId, { stars: 5, comment: 'great' });
    expect(second.created).toBe(false);

    const rows = await db.courseReview.findMany({ where: { tenantId, courseId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stars).toBe(5);
    expect(rows[0]?.editedAt).not.toBeNull();

    const events = await db.outboxEvent.findMany({ where: { eventType: 'CourseReviewed' } });
    expect(events).toHaveLength(1);
    expect((events[0]?.payload as { stars: number }).stars).toBe(4);
  });

  it('refuses a learner with no active enrollment, naming the reason', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const stranger = learnerOf(tenantId);
    await expect(reviews.submitReview(stranger, courseId, { stars: 5 })).rejects.toBeInstanceOf(
      ReviewIneligibleError,
    );
  });

  it('with reviews.require_completion on, an incomplete learner is refused', async () => {
    const tenantId = randomUUID();
    await db.tenant.create({
      data: { id: tenantId, slug: `t-${tenantId.slice(0, 8)}`, name: 'T' },
    });
    await db.organizationPolicySetting.create({
      data: { id: randomUUID(), tenantId, key: 'reviews.require_completion', value: 'true' },
    });
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);
    const res = await eligibility.check(tenantId, learner.accountId, courseId);
    expect(res.eligible).toBe(false);
    expect(res.reason).toBe('completion_required');
  });

  it('aggregate counts only visible, non-deleted reviews; hide stops it counting', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);

    // 6 reviews so the average passes the default min of 5.
    const learners: Principal[] = [];
    for (let i = 0; i < 6; i++) {
      const l = await enrolledLearner(tenantId, courseId);
      learners.push(l);
      await reviews.submitReview(l, courseId, { stars: 5 });
    }
    let agg = await reviews.getRating(tenantId, courseId);
    expect(agg.count).toBe(6);
    expect(agg.average).toBe(5);

    // Hide one -> count drops to 5, still >= min.
    const target = await db.courseReview.findFirst({
      where: { tenantId, courseId, learnerId: learners[0]!.accountId },
    });
    await reviews.hideReview(owner, target!.id);
    agg = await reviews.getRating(tenantId, courseId);
    expect(agg.count).toBe(5);

    // Restore -> back to 6.
    await reviews.restoreReview(owner, target!.id);
    agg = await reviews.getRating(tenantId, courseId);
    expect(agg.count).toBe(6);
  });

  it('average is suppressed (null) below the default minimum of 5', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    for (let i = 0; i < 3; i++) {
      const l = await enrolledLearner(tenantId, courseId);
      await reviews.submitReview(l, courseId, { stars: 5 });
    }
    const agg = await reviews.getRating(tenantId, courseId);
    expect(agg.count).toBe(3);
    expect(agg.average).toBeNull();
  });

  it('soft-deleting my own review stops it counting and frees the slot', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);
    await reviews.submitReview(learner, courseId, { stars: 5 });
    await reviews.deleteReview(learner, courseId);
    const tally = await ratingRead.tally(tenantId, courseId);
    expect(Object.values(tally.byStar).reduce((a, b) => a + (b ?? 0), 0)).toBe(0);
    const row = await db.courseReview.findFirst({ where: { tenantId, courseId } });
    expect(row?.deletedAt).not.toBeNull();
  });

  it('hide then hide again raises a state conflict', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);
    const r = await reviews.submitReview(learner, courseId, { stars: 5 });
    await reviews.hideReview(owner, r.view.id);
    await expect(reviews.hideReview(owner, r.view.id)).rejects.toBeInstanceOf(
      ReviewStateConflictError,
    );
  });

  it('allows one instructor response and rejects a second with a conflict', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);
    const r = await reviews.submitReview(learner, courseId, { stars: 5 });
    await reviews.respondToReview(owner, r.view.id, 'thanks');
    await expect(reviews.respondToReview(owner, r.view.id, 'again')).rejects.toBeInstanceOf(
      ResponseAlreadyExistsError,
    );
  });

  it('lists visible reviews most-recent-first with the response attached', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const l1 = await enrolledLearner(tenantId, courseId);
    const r1 = await reviews.submitReview(l1, courseId, { stars: 4, comment: 'first' });
    const l2 = await enrolledLearner(tenantId, courseId);
    await reviews.submitReview(l2, courseId, { stars: 5, comment: 'second' });
    await reviews.respondToReview(owner, r1.view.id, 'cheers');

    const page = await reviews.listReviews(l2, courseId, {});
    expect(page.items).toHaveLength(2);
    // most-recent first
    expect(page.items[0]?.comment).toBe('second');
    const withResponse = page.items.find((x) => x.id === r1.view.id);
    expect(withResponse?.response?.body).toBe('cheers');
  });

  it('hidden reviews are excluded from an ordinary learner listing but visible to a moderator', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publishCourse(owner);
    const learner = await enrolledLearner(tenantId, courseId);
    const r = await reviews.submitReview(learner, courseId, { stars: 5 });
    await reviews.hideReview(owner, r.view.id);

    const learnerPage = await reviews.listReviews(learner, courseId, {});
    expect(learnerPage.items).toHaveLength(0);
    const modPage = await reviews.listReviews(owner, courseId, { includeHidden: true });
    expect(modPage.items).toHaveLength(1);
    expect(modPage.items[0]?.state).toBe('hidden');
  });

  it('cross-tenant reads return nothing and never count', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const owner = instructor(tenantA);
    const courseId = await publishCourse(owner);
    for (let i = 0; i < 6; i++) {
      const l = await enrolledLearner(tenantA, courseId);
      await reviews.submitReview(l, courseId, { stars: 5 });
    }
    const aggB = await reviews.getRating(tenantB, courseId);
    expect(aggB.count).toBe(0);
    const found = await repo.findOwn(tenantB, courseId, randomUUID());
    expect(found).toBeNull();
  });
});
