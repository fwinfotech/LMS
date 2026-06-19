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
const completionRepo = new PrismaCourseCompletionRepository();
const progress = new ProgressService(
  new PrismaCompletionRepository(),
  new PrismaPublishedLessonLookup(),
  enrollments,
  ids,
  clock,
  completionRepo,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('course-completion safety invariants (Art. II/IV/VII/XIV)', () => {
  const db = createTestClient();

  const addLesson = async (me: Principal, courseId: string, sectionId: string, title: string) => {
    const l = await lessons.createLesson(me, courseId, sectionId, { title });
    await lessons.setBlocks(me, courseId, l.id, [{ kind: 'text', text: 'x' }]);
    await lessons.publishLesson(me, courseId, l.id);
    return l.id;
  };

  const setup = async (tenantId: string) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const lessonId = await addLesson(me, c.id, sectionId, 'L');
    await courses.publish(me, c.id);
    return { me, courseId: c.id, sectionId, lessonId };
  };

  const completedEvents = (tenantId: string) =>
    db.outboxEvent.count({
      where: { tenantId, eventType: 'CourseCompleted', aggregateType: 'CourseCompletion' },
    });

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('EXACTLY-ONCE: CourseCompleted emitted once per (tenant,learner,course)', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    // Drive the completion path repeatedly: the record is idempotent and only the FIRST 100% latches.
    await progress.recordCompletion(learner, courseId, lessonId);
    await progress.recordCompletion(learner, courseId, lessonId);
    await progress.recordCompletion(learner, courseId, lessonId);
    await progress.getProgress(learner, courseId);

    // INV-1 AT-MOST-ONE-LATCH: exactly one course_completion row.
    expect(
      await db.courseCompletion.count({
        where: { tenantId, learnerId: learner.accountId, courseId },
      }),
    ).toBe(1);
    // INV-2 EXACTLY-ONE-EVENT: exactly one CourseCompleted outbox event.
    expect(await completedEvents(tenantId)).toBe(1);
  });

  it('AT-MOST-ONE-LATCH: a direct duplicate latch (P2002) is a swallowed no-op — no second row, no second event', async () => {
    const tenantId = randomUUID();
    const learnerId = randomUUID();
    const courseId = randomUUID();
    const base = {
      tenantId,
      learnerId,
      courseId,
      completedAt: new Date('2026-06-20T10:15:00.000Z'),
    };

    await completionRepo.latch({ id: randomUUID(), ...base });
    // a concurrent/replayed latch with a NEW id but the same natural key must be swallowed
    await completionRepo.latch({ id: randomUUID(), ...base });

    expect(await db.courseCompletion.count({ where: { tenantId, learnerId, courseId } })).toBe(1);
    expect(await completedEvents(tenantId)).toBe(1);
  });

  it('IMMUTABLE-MOMENT: completedAt is fixed at first latch and never changes on re-record', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    await progress.recordCompletion(learner, courseId, lessonId);
    const first = (await progress.getCompletion(learner, courseId)).completedAt;
    await progress.recordCompletion(learner, courseId, lessonId); // re-record
    const again = (await progress.getCompletion(learner, courseId)).completedAt;
    expect(again).toBe(first);
  });

  it('LATCH-SURVIVES-CONTENT-CHANGE: adding a lesson after completion does not un-latch or re-emit', async () => {
    const tenantId = randomUUID();
    const { me, courseId, sectionId, lessonId } = await setup(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    await progress.recordCompletion(learner, courseId, lessonId); // latch
    await addLesson(me, courseId, sectionId, 'L2'); // new countable lesson after completion

    const p = await progress.getProgress(learner, courseId);
    expect(p.percentage).toBeLessThan(100); // live percentage drops
    expect((await progress.getCompletion(learner, courseId)).completed).toBe(true); // fact persists
    expect(
      await db.courseCompletion.count({
        where: { tenantId, learnerId: learner.accountId, courseId },
      }),
    ).toBe(1);
    expect(await completedEvents(tenantId)).toBe(1); // not re-emitted
  });

  it('TENANT-ISOLATION: a different organization sees 0 completion facts and 0 events', async () => {
    const tenantA = randomUUID();
    const { courseId, lessonId } = await setup(tenantA);
    const learner = randomUUID();
    await enrollments.enroll({ accountId: learner, tenantId: tenantA, role: 'learner' }, courseId);
    await progress.recordCompletion(
      { accountId: learner, tenantId: tenantA, role: 'learner' },
      courseId,
      lessonId,
    );

    const tenantB = randomUUID();
    const fromB = await progress.getCompletion(
      { accountId: learner, tenantId: tenantB, role: 'learner' },
      courseId,
    );
    expect(fromB).toEqual({ completed: false, completedAt: null });
    expect(await completedEvents(tenantB)).toBe(0);
    // the only event carries tenantA
    expect(await completedEvents(tenantA)).toBe(1);
  });
});
