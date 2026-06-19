import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { AssessmentsService } from '../assessments/application/assessments.service';
import { PrismaAssessmentRepository } from '../assessments/infrastructure/prisma-assessment.repository';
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
import { CalendarService } from './calendar.module';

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
const calendar = new CalendarService(enrollments);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('calendar (aggregation + scoping)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('surfaces due-dates only for the learner’s enrolled courses, with an ICS feed', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    const a = await assessments.create(me, c.id, 'Quiz');
    await assessments.setQuestions(me, a.id, [
      { type: 'true_false', prompt: 'Q', correctAnswers: [1] },
    ]);
    await assessments.update(me, a.id, { rules: { dueAt: new Date('2026-12-01T10:00:00Z') } });
    await assessments.publish(me, a.id);

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    expect(await calendar.upcoming(learner)).toHaveLength(0); // not enrolled → nothing

    await enrollments.enroll(learner, c.id);
    const events = await calendar.upcoming(learner);
    expect(events).toHaveLength(1);
    expect(events[0]!.title).toBe('Quiz');
    expect(await calendar.ics(learner)).toContain('BEGIN:VEVENT');
  });
});
