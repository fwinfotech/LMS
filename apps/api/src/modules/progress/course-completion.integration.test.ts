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
import {
  CourseCompletionAdapter,
  PrismaCourseCompletionRepository,
} from './infrastructure/prisma-course-completion.repository';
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
const completionRepo = new PrismaCourseCompletionRepository();
const progress = new ProgressService(
  new PrismaCompletionRepository(),
  new PrismaPublishedLessonLookup(),
  enrollments,
  ids,
  clock,
  completionRepo,
);
const adapter = new CourseCompletionAdapter(completionRepo);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('course completion latch (integration, 034)', () => {
  const db = createTestClient();

  const addLesson = async (me: Principal, courseId: string, sectionId: string, title: string) => {
    const l = await lessons.createLesson(me, courseId, sectionId, { title });
    await lessons.setBlocks(me, courseId, l.id, [{ kind: 'text', text: 'x' }]);
    await lessons.publishLesson(me, courseId, l.id);
    return l.id;
  };

  const setup = async (tenantId: string, lessonCount = 1) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const lessonIds: string[] = [];
    for (let i = 0; i < lessonCount; i++) {
      lessonIds.push(await addLesson(me, c.id, sectionId, `L${i}`));
    }
    await courses.publish(me, c.id);
    return { me, courseId: c.id, sectionId, lessonIds };
  };

  const courseCompletedOutboxCount = async (tenantId: string) =>
    db.outboxEvent.count({
      where: { tenantId, eventType: 'CourseCompleted', aggregateType: 'CourseCompletion' },
    });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('first 100% records exactly one course_completion row and one CourseCompleted outbox event', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 2);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    // halfway — no latch yet
    await progress.recordCompletion(learner, courseId, lessonIds[0]!);
    expect(
      await db.courseCompletion.count({
        where: { tenantId, learnerId: learner.accountId, courseId },
      }),
    ).toBe(0);
    expect(await courseCompletedOutboxCount(tenantId)).toBe(0);

    // final completion → first 100% → latch + one event
    const full = await progress.recordCompletion(learner, courseId, lessonIds[1]!);
    expect(full.percentage).toBe(100);
    expect(
      await db.courseCompletion.count({
        where: { tenantId, learnerId: learner.accountId, courseId },
      }),
    ).toBe(1);
    expect(await courseCompletedOutboxCount(tenantId)).toBe(1);
  });

  it('repeat completions and re-reads never produce a second latch or a second event', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    await progress.recordCompletion(learner, courseId, lessonIds[0]!); // 100% → latch
    await progress.recordCompletion(learner, courseId, lessonIds[0]!); // idempotent re-record
    await progress.getProgress(learner, courseId); // re-read
    await progress.getCompletion(learner, courseId); // re-read fact

    expect(
      await db.courseCompletion.count({
        where: { tenantId, learnerId: learner.accountId, courseId },
      }),
    ).toBe(1);
    expect(await courseCompletedOutboxCount(tenantId)).toBe(1);
  });

  it('findFact / getCompletion returns the immutable completedAt; the moment is stable across reads', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    expect(await progress.getCompletion(learner, courseId)).toEqual({
      completed: false,
      completedAt: null,
    });

    await progress.recordCompletion(learner, courseId, lessonIds[0]!);
    const first = await progress.getCompletion(learner, courseId);
    expect(first.completed).toBe(true);
    expect(first.completedAt).not.toBeNull();

    const again = await progress.getCompletion(learner, courseId);
    expect(again.completedAt).toBe(first.completedAt); // immutable
  });

  it('the latch survives a countable lesson being added (percentage drops below 100, no re-emit)', async () => {
    const tenantId = randomUUID();
    const { me, courseId, sectionId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    await progress.recordCompletion(learner, courseId, lessonIds[0]!); // 100% → latch
    const fact = await progress.getCompletion(learner, courseId);
    expect(fact.completed).toBe(true);

    // add a new countable lesson AFTER completion
    await addLesson(me, courseId, sectionId, 'L-new');

    // live percentage now drops below 100 …
    const p = await progress.getProgress(learner, courseId);
    expect(p.percentage).toBeLessThan(100);
    // … but the durable fact and its moment persist, and the event is not re-emitted
    const after = await progress.getCompletion(learner, courseId);
    expect(after.completed).toBe(true);
    expect(after.completedAt).toBe(fact.completedAt);
    expect(await courseCompletedOutboxCount(tenantId)).toBe(1);
    expect(await adapter.isCompleted(tenantId, learner.accountId, courseId)).toBe(true);
  });

  it('CourseCompletionAdapter exposes the durable fact and stays true after percentage drops', async () => {
    const tenantId = randomUUID();
    const { me, courseId, sectionId, lessonIds } = await setup(tenantId, 1);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    expect(await adapter.isCompleted(tenantId, learner.accountId, courseId)).toBe(false);
    expect(await adapter.completedAt(tenantId, learner.accountId, courseId)).toBeNull();

    await progress.recordCompletion(learner, courseId, lessonIds[0]!);
    expect(await adapter.isCompleted(tenantId, learner.accountId, courseId)).toBe(true);
    expect(await adapter.completedAt(tenantId, learner.accountId, courseId)).toBeInstanceOf(Date);

    await addLesson(me, courseId, sectionId, 'L-new');
    expect(await adapter.isCompleted(tenantId, learner.accountId, courseId)).toBe(true); // still latched
  });

  it('cross-tenant findFact / read returns completed:false (tenant isolation)', async () => {
    const tenantA = randomUUID();
    const { courseId, lessonIds } = await setup(tenantA, 1);
    const learner = randomUUID();
    await enrollments.enroll({ accountId: learner, tenantId: tenantA, role: 'learner' }, courseId);
    await progress.recordCompletion(
      { accountId: learner, tenantId: tenantA, role: 'learner' },
      courseId,
      lessonIds[0]!,
    );

    // same learner+course id, different tenant → no fact
    const fromB = await progress.getCompletion(
      { accountId: learner, tenantId: randomUUID(), role: 'learner' },
      courseId,
    );
    expect(fromB).toEqual({ completed: false, completedAt: null });
  });
});
