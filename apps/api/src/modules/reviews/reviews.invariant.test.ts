import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';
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
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from '../progress/infrastructure/prisma-progress.repository';
import { ReviewsService } from './application/reviews.service';
import { ReviewIneligibleError, ReviewModerationForbiddenError } from './domain/errors';
import { EnrollmentEligibilityAdapter } from './infrastructure/enrollment-eligibility.adapter';
import { OrgReviewSettingsAdapter } from './infrastructure/org-review-settings.adapter';
import { PostgresRatingReadAdapter } from './infrastructure/postgres-rating-read.adapter';
import { PrismaCourseOwnerAdapter } from './infrastructure/prisma-course-owner.adapter';
import { PrismaReviewRepository } from './infrastructure/prisma-review.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const auditCalls: AuditRecord[] = [];
const audit: AuditRecordPort = {
  record: async (r) => {
    auditCalls.push(r);
  },
};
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
const ratingRead = new PostgresRatingReadAdapter();
const repo = new PrismaReviewRepository();
const reviews = new ReviewsService(
  repo,
  ratingRead,
  new EnrollmentEligibilityAdapter(enrollments, progress),
  new OrgReviewSettingsAdapter(),
  new PrismaCourseOwnerAdapter(),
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

describe.skipIf(!hasTestDb)('reviews safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();

  const publish = async (owner: Principal): Promise<string> => {
    const c = await courses.create(owner, { title: 'C', description: 'd' });
    await courses.setSections(owner, c.id, [{ title: 'S' }]);
    await courses.publish(owner, c.id);
    return c.id;
  };
  const enrolled = async (tenantId: string, courseId: string): Promise<Principal> => {
    const l = learnerOf(tenantId);
    await enrollments.enroll(l, courseId);
    return l;
  };

  beforeEach(async () => {
    await resetDatabase(db);
    auditCalls.length = 0;
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('INV-1 ONE-REVIEW-PER-LEARNER: repeat submission updates, never duplicates', async () => {
    const tenantId = randomUUID();
    const courseId = await publish(instructor(tenantId));
    const learner = await enrolled(tenantId, courseId);
    await reviews.submitReview(learner, courseId, { stars: 3 });
    await reviews.submitReview(learner, courseId, { stars: 4 });
    await reviews.submitReview(learner, courseId, { stars: 5 });
    const count = await db.courseReview.count({
      where: { tenantId, courseId, learnerId: learner.accountId },
    });
    expect(count).toBe(1);
  });

  it('INV-1 DB-LEVEL: the (tenant,course,learner) unique blocks a duplicate row', async () => {
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const learnerId = randomUUID();
    await db.courseReview.create({
      data: { id: randomUUID(), tenantId, courseId, learnerId, stars: 5 },
    });
    await expect(
      db.courseReview.create({
        data: { id: randomUUID(), tenantId, courseId, learnerId, stars: 1 },
      }),
    ).rejects.toThrow();
  });

  it('INV-3 ONE-RESPONSE-PER-REVIEW: the (reviewId) unique blocks a second response row', async () => {
    const tenantId = randomUUID();
    const reviewId = randomUUID();
    await db.reviewResponse.create({
      data: { id: randomUUID(), tenantId, reviewId, responderId: randomUUID(), body: 'a' },
    });
    await expect(
      db.reviewResponse.create({
        data: { id: randomUUID(), tenantId, reviewId, responderId: randomUUID(), body: 'b' },
      }),
    ).rejects.toThrow();
  });

  it('INV-3 ELIGIBILITY: an ineligible learner is refused with the specific reason', async () => {
    const tenantId = randomUUID();
    const courseId = await publish(instructor(tenantId));
    const stranger = learnerOf(tenantId);
    await expect(reviews.submitReview(stranger, courseId, { stars: 5 })).rejects.toBeInstanceOf(
      ReviewIneligibleError,
    );
  });

  it('INV-4 HIDDEN/DELETED-NEVER-COUNT: hidden and soft-deleted reviews are excluded', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publish(owner);
    const l1 = await enrolled(tenantId, courseId);
    const r1 = await reviews.submitReview(l1, courseId, { stars: 5 });
    const l2 = await enrolled(tenantId, courseId);
    await reviews.submitReview(l2, courseId, { stars: 5 });

    await reviews.hideReview(owner, r1.view.id);
    let tally = await ratingRead.tally(tenantId, courseId);
    expect(tally.byStar[5] ?? 0).toBe(1);

    await reviews.deleteReview(l2, courseId);
    tally = await ratingRead.tally(tenantId, courseId);
    expect(Object.values(tally.byStar).reduce((a, b) => a + (b ?? 0), 0)).toBe(0);
  });

  it('INV-5 AVERAGE-SUPPRESSED-BELOW-MIN: null below the default minimum, present at it', async () => {
    const tenantId = randomUUID();
    const courseId = await publish(instructor(tenantId));
    for (let i = 0; i < 4; i++) {
      await reviews.submitReview(await enrolled(tenantId, courseId), courseId, { stars: 5 });
    }
    expect((await reviews.getRating(tenantId, courseId)).average).toBeNull();
    await reviews.submitReview(await enrolled(tenantId, courseId), courseId, { stars: 5 });
    expect((await reviews.getRating(tenantId, courseId)).average).toBe(5);
  });

  it('INV-6 REVIEWS-RETAINED-ON-ACCESS-END: withdrawing keeps the review counting', async () => {
    const tenantId = randomUUID();
    const courseId = await publish(instructor(tenantId));
    const learner = await enrolled(tenantId, courseId);
    await reviews.submitReview(learner, courseId, { stars: 5 });
    await enrollments.withdraw(learner, courseId);
    const tally = await ratingRead.tally(tenantId, courseId);
    expect(tally.byStar[5] ?? 0).toBe(1);
    const row = await db.courseReview.findFirst({ where: { tenantId, courseId } });
    expect(row?.deletedAt).toBeNull();
  });

  it('INV-7 TENANT-ISOLATION: a cross-org read sees and counts nothing', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const courseId = await publish(instructor(tenantA));
    for (let i = 0; i < 6; i++) {
      await reviews.submitReview(await enrolled(tenantA, courseId), courseId, { stars: 5 });
    }
    expect((await reviews.getRating(tenantB, courseId)).count).toBe(0);
    expect((await reviews.getRating(tenantA, courseId)).count).toBe(6);
  });

  it('INV-7 MODERATION AUTHZ: a learner cannot respond as the instructor', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publish(owner);
    const learner = await enrolled(tenantId, courseId);
    const r = await reviews.submitReview(learner, courseId, { stars: 5 });
    await expect(reviews.respondToReview(learner, r.view.id, 'fake')).rejects.toBeInstanceOf(
      ReviewModerationForbiddenError,
    );
  });

  it('INV-8 MODERATION-AUDITED: hide, restore and delete each write an audit record', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const courseId = await publish(owner);
    const learner = await enrolled(tenantId, courseId);
    const r = await reviews.submitReview(learner, courseId, { stars: 5 });

    await reviews.hideReview(owner, r.view.id);
    await reviews.restoreReview(owner, r.view.id);
    await reviews.deleteReview(learner, courseId);

    const actions = auditCalls.map((a) => a.action);
    expect(actions).toContain('review.hidden');
    expect(actions).toContain('review.restored');
    expect(actions).toContain('review.deleted');
    for (const rec of auditCalls) {
      expect(rec.actorId).toBeTruthy();
      expect(rec.occurredAt).toBeInstanceOf(Date);
    }
  });
});
