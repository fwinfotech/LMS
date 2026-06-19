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
import { LessonsService } from '../lessons/application/lessons.service';
import { CourseReader } from '../lessons/infrastructure/course-reader';
import { AllAssetsAvailable, NoCompletions } from '../lessons/infrastructure/default-adapters';
import { PrismaLessonRepository } from '../lessons/infrastructure/prisma-lessons.repository';
import { ProgressService } from './application/progress.service';
import { ProgressForbiddenError } from './domain/errors';
import { PrismaCourseCompletionRepository } from './infrastructure/prisma-course-completion.repository';
import {
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from './infrastructure/prisma-progress.repository';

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
const lessons = new LessonsService(
  new PrismaLessonRepository(),
  new AllAssetsAvailable(),
  new NoCompletions(),
  courses,
  new CourseReader(),
  ids,
  clock,
  { isAllowed: async () => true }, // 035: default-allow entitlement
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
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('progress safety invariants (Art. III/IV)', () => {
  const db = createTestClient();
  const setup = async (tenantId: string) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const l = await lessons.createLesson(me, c.id, sectionId, { title: 'L' });
    await lessons.setBlocks(me, c.id, l.id, [{ kind: 'text', text: 'x' }]);
    await lessons.publishLesson(me, c.id, l.id);
    await courses.publish(me, c.id);
    return { courseId: c.id, lessonId: l.id };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('ENROLLED-ONLY: a non-enrolled learner cannot record progress', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId } = await setup(tenantId);
    const outsider: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(progress.recordCompletion(outsider, courseId, lessonId)).rejects.toBeInstanceOf(
      ProgressForbiddenError,
    );
  });

  it('completions never cross organizations (Art. IV)', async () => {
    const tenantA = randomUUID();
    const { courseId, lessonId } = await setup(tenantA);
    const learner = randomUUID();
    await enrollments.enroll({ accountId: learner, tenantId: tenantA, role: 'learner' }, courseId);
    await progress.recordCompletion(
      { accountId: learner, tenantId: tenantA, role: 'learner' },
      courseId,
      lessonId,
    );

    const fromB = await progress.getProgress(
      { accountId: learner, tenantId: randomUUID(), role: 'learner' },
      courseId,
    );
    expect(fromB.completed).toBe(0);
  });
});
