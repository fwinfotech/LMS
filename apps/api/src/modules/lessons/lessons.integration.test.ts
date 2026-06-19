import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { CourseNotPublishableError } from '../courses/domain/errors';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { LessonsService } from './application/lessons.service';
import { LessonNotPublishableError } from './domain/errors';
import type { CompletionPort, MediaAvailabilityPort } from './domain/ports';
import { CourseReader } from './infrastructure/course-reader';
import { AllAssetsAvailable, NoCompletions } from './infrastructure/default-adapters';
import { LessonContentCheck } from './infrastructure/lesson-content-check';
import { PrismaLessonRepository } from './infrastructure/prisma-lessons.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const registry = new CourseContentRegistry();
const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  registry,
);
registry.register(new LessonContentCheck()); // course publish now requires a published lesson per section

const lessonRepo = new PrismaLessonRepository();
const reader = new CourseReader();
const makeLessons = (
  media: MediaAvailabilityPort,
  completion: CompletionPort = new NoCompletions(),
) =>
  new LessonsService(lessonRepo, media, completion, courses, reader, ids, clock, {
    isAllowed: async () => true, // 035: default-allow entitlement; content gating is covered in entitlement tests
  });
const lessons = makeLessons(new AllAssetsAvailable());

const instructor = (tenantId: string, accountId = randomUUID()): Principal => ({
  accountId,
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('lessons & content (integration)', () => {
  const db = createTestClient();
  const courseWithSection = async (me: Principal) => {
    const course = await courses.create(me, { title: 'Course', description: 'd' });
    await courses.setSections(me, course.id, [{ title: 'Section 1' }]);
    const sectionId = (await courses.get(me, course.id)).sections[0]!.id;
    return { courseId: course.id, sectionId };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('creates lessons in order and reorders them (FR-001/002/003)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const a = await lessons.createLesson(me, courseId, sectionId, {
      title: 'A',
      durationMinutes: 10,
    });
    const b = await lessons.createLesson(me, courseId, sectionId, { title: 'B' });
    expect([a.position, b.position]).toEqual([0, 1]);

    await lessons.reorderLessons(me, courseId, sectionId, [b.id, a.id]);
    const curriculum = await lessons.getCurriculum(me, courseId);
    expect(curriculum.sections[0]!.lessons.map((l) => l.title)).toEqual(['B', 'A']);
  });

  it('refuses to publish an empty lesson, and one referencing an unavailable asset (FR-007/008)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const lesson = await lessons.createLesson(me, courseId, sectionId, { title: 'L' });

    await expect(lessons.publishLesson(me, courseId, lesson.id)).rejects.toBeInstanceOf(
      LessonNotPublishableError,
    );

    await lessons.setBlocks(me, courseId, lesson.id, [{ kind: 'video', assetKey: 'vid-1' }]);
    const strictMedia = makeLessons({ unavailable: async () => ['vid-1'] });
    await expect(strictMedia.publishLesson(me, courseId, lesson.id)).rejects.toBeInstanceOf(
      LessonNotPublishableError,
    );

    // once available, it publishes
    const published = await lessons.publishLesson(me, courseId, lesson.id);
    expect(published.published).toBe(true);
  });

  it('extends the course publish rule: every section needs a published lesson', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);

    await expect(courses.publish(me, courseId)).rejects.toBeInstanceOf(CourseNotPublishableError);

    const lesson = await lessons.createLesson(me, courseId, sectionId, { title: 'L' });
    await lessons.setBlocks(me, courseId, lesson.id, [{ kind: 'text', text: 'hi' }]);
    await lessons.publishLesson(me, courseId, lesson.id);

    const course = await courses.publish(me, courseId);
    expect(course.lifecycleState).toBe('published');
  });

  it('learner curriculum hides unpublished/not-released/locked content (FR-010/011/015)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);

    const open = await lessons.createLesson(me, courseId, sectionId, { title: 'Open' });
    await lessons.setBlocks(me, courseId, open.id, [{ kind: 'text', text: 'visible' }]);
    await lessons.publishLesson(me, courseId, open.id);

    const future = await lessons.createLesson(me, courseId, sectionId, { title: 'Future' });
    await lessons.setBlocks(me, courseId, future.id, [{ kind: 'text', text: 'later' }]);
    await lessons.publishLesson(me, courseId, future.id);
    await lessons.setRelease(me, courseId, future.id, new Date(Date.now() + 86_400_000));

    await lessons.createLesson(me, courseId, sectionId, { title: 'Draft' }); // unpublished

    // publish the course so learners can read it
    await courses.publish(me, courseId);

    const learner: Principal = { accountId: randomUUID(), tenantId: me.tenantId, role: 'learner' };
    const view = await lessons.getLearnerCurriculum(learner, courseId);
    const titles = view.sections[0]!.lessons.map((l) => l.title);
    expect(titles).toEqual(['Open', 'Future']); // Draft (unpublished) excluded
    const openView = view.sections[0]!.lessons.find((l) => l.title === 'Open')!;
    expect(openView.available).toBe(true);
    expect(openView.blocks).toHaveLength(1);
    const futureView = view.sections[0]!.lessons.find((l) => l.title === 'Future')!;
    expect(futureView.available).toBe(false);
    expect(futureView.reason).toBe('not_released');
    expect(futureView.blocks).toHaveLength(0); // content withheld
  });

  it('a prerequisite locks a lesson until completion (FR-012)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const intro = await lessons.createLesson(me, courseId, sectionId, { title: 'Intro' });
    const advanced = await lessons.createLesson(me, courseId, sectionId, { title: 'Advanced' });
    for (const l of [intro, advanced]) {
      await lessons.setBlocks(me, courseId, l.id, [{ kind: 'text', text: 'c' }]);
      await lessons.publishLesson(me, courseId, l.id);
    }
    await lessons.setPrerequisites(me, courseId, advanced.id, [intro.id]);
    await courses.publish(me, courseId);

    const learner: Principal = { accountId: randomUUID(), tenantId: me.tenantId, role: 'learner' };
    // default completion = nothing done → advanced is locked
    const locked = (
      await lessons.getLearnerCurriculum(learner, courseId)
    ).sections[0]!.lessons.find((l) => l.title === 'Advanced')!;
    expect(locked.reason).toBe('locked');
    expect(locked.blocks).toHaveLength(0);

    // with intro completed, advanced unlocks
    const completedIntro: CompletionPort = { completedLessonIds: async () => new Set([intro.id]) };
    const unlockedView = await makeLessons(
      new AllAssetsAvailable(),
      completedIntro,
    ).getLearnerCurriculum(learner, courseId);
    const unlocked = unlockedView.sections[0]!.lessons.find((l) => l.title === 'Advanced')!;
    expect(unlocked.available).toBe(true);
    expect(unlocked.blocks).toHaveLength(1);
  });

  it('reorder rejects a section from another course and duplicate ids (FR-003)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const a = await lessons.createLesson(me, courseId, sectionId, { title: 'A' });
    const b = await lessons.createLesson(me, courseId, sectionId, { title: 'B' });
    await expect(lessons.reorderLessons(me, courseId, sectionId, [a.id, a.id])).rejects.toThrow();
    const other = await courseWithSection(me); // a different course's section
    await expect(
      lessons.reorderLessons(me, courseId, other.sectionId, [a.id, b.id]),
    ).rejects.toThrow();
  });

  it('setPrerequisites rejects an id that is not a lesson of this course', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const l = await lessons.createLesson(me, courseId, sectionId, { title: 'L' });
    await expect(lessons.setPrerequisites(me, courseId, l.id, [randomUUID()])).rejects.toThrow();
  });

  it('a prerequisite pointing at a deleted lesson does not lock the dependent', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    const intro = await lessons.createLesson(me, courseId, sectionId, { title: 'Intro' });
    const adv = await lessons.createLesson(me, courseId, sectionId, { title: 'Adv' });
    for (const l of [intro, adv]) {
      await lessons.setBlocks(me, courseId, l.id, [{ kind: 'text', text: 'c' }]);
      await lessons.publishLesson(me, courseId, l.id);
    }
    await lessons.setPrerequisites(me, courseId, adv.id, [intro.id]);
    await lessons.removeLesson(me, courseId, intro.id); // soft-delete the prerequisite
    await courses.publish(me, courseId);

    const learner: Principal = { accountId: randomUUID(), tenantId: me.tenantId, role: 'learner' };
    const adView = (
      await lessons.getLearnerCurriculum(learner, courseId)
    ).sections[0]!.lessons.find((l) => l.title === 'Adv')!;
    expect(adView.available).toBe(true); // dangling prerequisite ignored
  });

  it('removing a section cascade-deletes its lessons (FR-016)', async () => {
    const me = instructor(randomUUID());
    const { courseId, sectionId } = await courseWithSection(me);
    await lessons.createLesson(me, courseId, sectionId, { title: 'L' });
    expect(await db.lesson.count({ where: { courseId } })).toBe(1);
    await courses.setSections(me, courseId, []); // remove the only section (course is a draft)
    expect(await db.lesson.count({ where: { courseId } })).toBe(0); // cascaded
  });
});
