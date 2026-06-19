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
import { LessonNotCompletableError, ProgressForbiddenError } from './domain/errors';
import { PrismaCourseCompletionRepository } from './infrastructure/prisma-course-completion.repository';
import {
  CompletionAdapter,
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

describe.skipIf(!hasTestDb)('progress (integration)', () => {
  const db = createTestClient();
  const setup = async (tenantId: string, lessonCount = 1) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const lessonIds: string[] = [];
    for (let i = 0; i < lessonCount; i++) {
      const l = await lessons.createLesson(me, c.id, sectionId, { title: `L${i}` });
      await lessons.setBlocks(me, c.id, l.id, [{ kind: 'text', text: 'x' }]);
      await lessons.publishLesson(me, c.id, l.id);
      lessonIds.push(l.id);
    }
    await courses.publish(me, c.id);
    return { courseId: c.id, lessonIds };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('records completion (idempotent) and computes percentage (Art. II/III)', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 2);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    const half = await progress.recordCompletion(learner, courseId, lessonIds[0]!);
    expect(half).toMatchObject({ completed: 1, total: 2, percentage: 50 });

    await progress.recordCompletion(learner, courseId, lessonIds[0]!); // idempotent
    expect((await progress.getProgress(learner, courseId)).completed).toBe(1);
    expect(
      await db.lessonCompletion.count({ where: { courseId, learnerId: learner.accountId } }),
    ).toBe(1);

    const full = await progress.recordCompletion(learner, courseId, lessonIds[1]!);
    expect(full.percentage).toBe(100);
  });

  it('refuses progress for a non-enrolled learner and for an unpublished/foreign lesson', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };

    await expect(
      progress.recordCompletion(learner, courseId, lessonIds[0]!),
    ).rejects.toBeInstanceOf(ProgressForbiddenError);

    await enrollments.enroll(learner, courseId);
    await expect(progress.recordCompletion(learner, courseId, randomUUID())).rejects.toBeInstanceOf(
      LessonNotCompletableError,
    );
  });

  it('CompletionAdapter exposes completions to 012 prerequisite gating', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    await progress.recordCompletion(learner, courseId, lessonIds[0]!);

    const completed = await new CompletionAdapter().completedLessonIds(
      tenantId,
      learner.accountId,
      courseId,
    );
    expect(completed.has(lessonIds[0]!)).toBe(true);
  });
});
