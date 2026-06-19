import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { NotFoundError } from '@repo/shared-kernel';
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
import { SubmissionsService } from './application/submissions.service';
import { FilesNotReadyError, MaxAttemptsReachedError } from './domain/submission';
import { PrismaSubmissionRepository } from './infrastructure/prisma-submission.repository';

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
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('submission safety invariants (Art. II/IV)', () => {
  const db = createTestClient();
  const setup = async (tenantId: string) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    const a = await assessments.create(me, c.id, 'Quiz');
    await assessments.setQuestions(me, a.id, [
      { type: 'true_false', prompt: 'Q', correctAnswers: [1] },
    ]);
    await assessments.publish(me, a.id);
    const qid = (await assessments.getForAuthor(me, a.id)).questions[0]!.id;
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, c.id);
    return { assessmentId: a.id, qid, learner };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('captures a submission once and enforces the attempt limit', async () => {
    const tenantId = randomUUID();
    const { assessmentId, qid, learner } = await setup(tenantId);
    const first = await submissions.submit(learner, assessmentId, {
      answers: [{ questionId: qid, response: [1] }],
    });
    expect(first.status).toBe('submitted');
    expect(first.attemptNumber).toBe(1);
    // maxAttempts defaults to 1 → a second attempt is refused
    await expect(
      submissions.submit(learner, assessmentId, { answers: [{ questionId: qid, response: [0] }] }),
    ).rejects.toBeInstanceOf(MaxAttemptsReachedError);
  });

  it('NO GRADE BEFORE EXISTS: grading a non-existent submission is refused', async () => {
    await expect(
      submissions.applyGrade(randomUUID(), randomUUID(), {
        score: 1,
        maxScore: 1,
        feedback: null,
        gradedBy: randomUUID(),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses a submission that references an unavailable file (AV-gated)', async () => {
    const tenantId = randomUUID();
    const { assessmentId, qid, learner } = await setup(tenantId);
    await expect(
      submissions.submit(learner, assessmentId, {
        answers: [{ questionId: qid, response: [1] }],
        fileAssetIds: [randomUUID()],
      }),
    ).rejects.toBeInstanceOf(FilesNotReadyError);
  });

  it('submissions are invisible across organizations (Art. IV)', async () => {
    const tenantId = randomUUID();
    const { assessmentId, qid, learner } = await setup(tenantId);
    const s = await submissions.submit(learner, assessmentId, {
      answers: [{ questionId: qid, response: [1] }],
    });
    expect(await submissions.rawById(randomUUID(), s.id)).toBeNull();
  });
});
