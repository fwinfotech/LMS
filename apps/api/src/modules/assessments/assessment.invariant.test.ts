import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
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
import { AssessmentsService } from './application/assessments.service';
import { PrismaAssessmentRepository } from './infrastructure/prisma-assessment.repository';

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
const assessments = new AssessmentsService(
  new PrismaAssessmentRepository(),
  courses,
  enrollments,
  ids,
  clock,
  audit,
  { isAllowed: async () => true }, // 035: default-allow entitlement; deny-mode gating covered in the entitlement-gate test
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('assessment safety invariants (Art. II/IV)', () => {
  const db = createTestClient();
  const publishedCourse = async (me: Principal) => {
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    return c.id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('learner take view never exposes correct answers, and requires enrollment + published', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const a = await assessments.create(me, courseId, 'Quiz');
    await assessments.setQuestions(me, a.id, [
      { type: 'mcq_single', prompt: 'Q', options: ['a', 'b'], correctAnswers: [1] },
    ]);

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    // not published yet → not found for take
    await expect(assessments.getForLearner(learner, a.id)).rejects.toBeInstanceOf(NotFoundError);
    await assessments.publish(me, a.id);
    // published but not enrolled → forbidden
    await expect(assessments.getForLearner(learner, a.id)).rejects.toBeInstanceOf(ForbiddenError);

    await enrollments.enroll(learner, courseId);
    const take = await assessments.getForLearner(learner, a.id);
    const q = take.questions[0] as Record<string, unknown>;
    expect('correctAnswers' in q).toBe(false); // answers withheld
    expect(q.options).toEqual(['a', 'b']);
  });

  it('assessments are invisible across organizations', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const a = await assessments.create(me, courseId, 'Quiz');
    await expect(assessments.getForAuthor(instructor(randomUUID()), a.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
