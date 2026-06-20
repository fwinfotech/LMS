import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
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
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { RubricsService } from '../rubrics/application/rubrics.service';
import { PrismaRubricRepository } from '../rubrics/infrastructure/prisma-rubric.repository';
import { SubmissionsService } from '../submissions/application/submissions.service';
import { PrismaSubmissionRepository } from '../submissions/infrastructure/prisma-submission.repository';
import { GradingService } from './application/grading.service';
import { PrismaRubricAssessmentRepository } from './infrastructure/prisma-rubric-assessment.repository';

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
const submissions = new SubmissionsService(
  new PrismaSubmissionRepository(),
  assessments,
  new MediaAvailabilityAdapter(),
  ids,
  clock,
  audit,
);
const rubrics = new RubricsService(new PrismaRubricRepository(), assessments, ids, clock);
const grading = new GradingService(
  submissions,
  assessments,
  rubrics,
  new PrismaRubricAssessmentRepository(),
  ids,
  clock,
  audit,
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('grading safety invariants (Art. II/V — GATE)', () => {
  const db = createTestClient();
  const setup = async (tenantId: string, me: Principal) => {
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    const a = await assessments.create(me, c.id, 'Quiz');
    await assessments.setQuestions(me, a.id, [
      { type: 'true_false', prompt: 'Q1', correctAnswers: [1], points: 1 },
      { type: 'true_false', prompt: 'Q2', correctAnswers: [1], points: 1 },
    ]);
    await assessments.publish(me, a.id);
    const qs = (await assessments.getForAuthor(me, a.id)).questions;
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, c.id);
    const sub = await submissions.submit(learner, a.id, {
      answers: [
        { questionId: qs[0]!.id, response: [1] }, // correct
        { questionId: qs[1]!.id, response: [0] }, // wrong
      ],
    });
    return { submissionId: sub.id };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('NO GRADE BEFORE SUBMISSION: auto-grading a non-existent submission is refused', async () => {
    await expect(grading.autoGrade(instructor(randomUUID()), randomUUID())).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('auto-grades by the owning instructor and finalizes the score on the submission', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const { submissionId } = await setup(tenantId, me);
    const result = await grading.autoGrade(me, submissionId);
    expect(result).toMatchObject({ score: 1, maxScore: 2, status: 'graded' });
    const row = await db.submission.findFirst({ where: { id: submissionId } });
    expect(row?.status).toBe('graded');
    expect(row?.score).toBe(1);
  });

  it('a non-owning instructor cannot grade another course’s submission (Art. V)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const { submissionId } = await setup(tenantId, me);
    const stranger = instructor(tenantId); // same org, not the course owner
    await expect(grading.autoGrade(stranger, submissionId)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
