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
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from '../progress/infrastructure/prisma-progress.repository';
import {
  RatingProjectionAdapter,
  RatingSignalAdapter as ReviewsRatingSignalAdapter,
} from '../reviews/application/rating-projection.adapter';
import { ReviewsService } from '../reviews/application/reviews.service';
import { EnrollmentEligibilityAdapter } from '../reviews/infrastructure/enrollment-eligibility.adapter';
import { OrgReviewSettingsAdapter } from '../reviews/infrastructure/org-review-settings.adapter';
import { PostgresRatingReadAdapter } from '../reviews/infrastructure/postgres-rating-read.adapter';
import { PrismaCourseOwnerAdapter } from '../reviews/infrastructure/prisma-course-owner.adapter';
import { PrismaReviewRepository } from '../reviews/infrastructure/prisma-review.repository';
import { RatingSignalAdapter } from './infrastructure/rating-signal.adapter';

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
const reviews = new ReviewsService(
  new PrismaReviewRepository(),
  new PostgresRatingReadAdapter(),
  new EnrollmentEligibilityAdapter(enrollments, progress),
  new OrgReviewSettingsAdapter(),
  new PrismaCourseOwnerAdapter(),
  policy,
  ids,
  clock,
  audit,
);

// The 047 rating-signal adapter wrapping 048's signal adapter.
const ratingSignal = new RatingSignalAdapter(
  new ReviewsRatingSignalAdapter(
    new RatingProjectionAdapter(new PostgresRatingReadAdapter(), new OrgReviewSettingsAdapter()),
  ),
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

describe.skipIf(!hasTestDb)('047 RatingSignalAdapter (integration) — reads 048 aggregate', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const publishCourse = async (owner: Principal): Promise<string> => {
    const c = await courses.create(owner, { title: 'C', description: 'd' });
    await courses.setSections(owner, c.id, [{ title: 'S' }]);
    await courses.publish(owner, c.id);
    return c.id;
  };

  it('returns ratingAvg null for an unrated course (no-penalty, FR-008)', async () => {
    const tenantId = randomUUID();
    const courseId = await publishCourse(instructor(tenantId));
    const sig = await ratingSignal.getRatingSignal(tenantId, courseId);
    expect(sig).toEqual({ ratingAvg: null, ratingCount: 0 });
  });

  it('returns the aggregate once enough reviews pass the org minimum', async () => {
    const tenantId = randomUUID();
    const courseId = await publishCourse(instructor(tenantId));
    for (let i = 0; i < 6; i++) {
      const learner = learnerOf(tenantId);
      await enrollments.enroll(learner, courseId);
      await reviews.submitReview(learner, courseId, { stars: 5 });
    }
    const sig = await ratingSignal.getRatingSignal(tenantId, courseId);
    expect(sig.ratingAvg).toBe(5);
    expect(sig.ratingCount).toBe(6);
  });
});
