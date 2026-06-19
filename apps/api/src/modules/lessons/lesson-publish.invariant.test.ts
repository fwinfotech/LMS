import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { CourseNotFoundError, NotCourseOwnerError } from '../courses/domain/errors';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { LessonsService } from './application/lessons.service';
import { LessonNotPublishableError } from './domain/errors';
import { CourseReader } from './infrastructure/course-reader';
import { AllAssetsAvailable, NoCompletions } from './infrastructure/default-adapters';
import { PrismaLessonRepository } from './infrastructure/prisma-lessons.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  clock,
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(),
);
const lessonRepo = new PrismaLessonRepository();
const lessons = new LessonsService(
  lessonRepo,
  new AllAssetsAvailable(),
  new NoCompletions(),
  courses,
  new CourseReader(),
  ids,
  clock,
  { isAllowed: async () => true }, // 035: default-allow entitlement
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('lesson safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();
  const setup = async (me: Principal) => {
    const course = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, course.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, course.id)).sections[0]!.id;
    const lesson = await lessons.createLesson(me, course.id, sectionId, { title: 'L' });
    return { courseId: course.id, lessonId: lesson.id };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('NO PUBLISH WITHOUT CONTENT: an empty lesson cannot be published and stays unpublished', async () => {
    const me = instructor(randomUUID());
    const { courseId, lessonId } = await setup(me);
    await expect(lessons.publishLesson(me, courseId, lessonId)).rejects.toBeInstanceOf(
      LessonNotPublishableError,
    );
    const row = await db.lesson.findFirst({ where: { id: lessonId } });
    expect(row?.published).toBe(false);
  });

  it('NO PUBLISH WITH UNAVAILABLE ASSET: a lesson referencing an undeliverable asset cannot publish', async () => {
    const me = instructor(randomUUID());
    const { courseId, lessonId } = await setup(me);
    await lessons.setBlocks(me, courseId, lessonId, [{ kind: 'file', assetKey: 'doc-9' }]);
    const strict = new LessonsService(
      lessonRepo,
      { unavailable: async () => ['doc-9'] },
      new NoCompletions(),
      courses,
      new CourseReader(),
      ids,
      clock,
      { isAllowed: async () => true }, // 035: default-allow entitlement
    );
    await expect(strict.publishLesson(me, courseId, lessonId)).rejects.toBeInstanceOf(
      LessonNotPublishableError,
    );
    expect((await db.lesson.findFirst({ where: { id: lessonId } }))?.published).toBe(false);
  });

  it('lessons are invisible across organizations and to non-owners (Art. IV/V)', async () => {
    const tenantA = randomUUID();
    const me = instructor(tenantA);
    const { courseId, lessonId } = await setup(me);

    const otherTenant = instructor(randomUUID());
    await expect(
      lessons.updateLesson(otherTenant, courseId, lessonId, { title: 'X' }),
    ).rejects.toBeInstanceOf(CourseNotFoundError);

    const otherInstructor = instructor(tenantA);
    await expect(
      lessons.updateLesson(otherInstructor, courseId, lessonId, { title: 'X' }),
    ).rejects.toBeInstanceOf(NotCourseOwnerError);
  });
});
