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
import { GradingService } from '../grading/application/grading.service';
import { PrismaRubricAssessmentRepository } from '../grading/infrastructure/prisma-rubric-assessment.repository';
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { RubricsService } from '../rubrics/application/rubrics.service';
import { PrismaRubricRepository } from '../rubrics/infrastructure/prisma-rubric.repository';
import { SubmissionsService } from '../submissions/application/submissions.service';
import { PrismaSubmissionRepository } from '../submissions/infrastructure/prisma-submission.repository';
import { PoolService } from './application/pool.service';
import { QuestionBankService } from './application/question-bank.service';
import { PrismaBankItemRepository } from './infrastructure/prisma-bank-item.repository';
import {
  PrismaAttemptSelectionRepository,
  PrismaPoolRepository,
} from './infrastructure/prisma-pool.repository';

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
  { isAllowed: async () => true },
);
const bankRepo = new PrismaBankItemRepository();
const bank = new QuestionBankService(bankRepo, assessments, ids, clock);
const poolRepo = new PrismaPoolRepository();
const selectionRepo = new PrismaAttemptSelectionRepository();
const pools = new PoolService(poolRepo, selectionRepo, assessments, ids, clock);
const rubrics = new RubricsService(new PrismaRubricRepository(), assessments, ids, clock);
const submissions = new SubmissionsService(
  new PrismaSubmissionRepository(),
  assessments,
  new MediaAvailabilityAdapter(),
  ids,
  clock,
  audit,
);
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
const ownedCourse = async (me: Principal) => {
  const c = await courses.create(me, { title: 'C', description: 'd' });
  await courses.setSections(me, c.id, [{ title: 'S' }]);
  await courses.publish(me, c.id);
  return c.id;
};

describe.skipIf(!hasTestDb)('044 question-bank / pool / rubric integration', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('bank version append is monotonic and snapshot records the version; resync re-copies the latest', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Quiz');

    const item = await bank.createItem(me, {
      type: 'short_text',
      prompt: 'v1 prompt',
      correctAnswers: ['a'],
    });
    expect(item.currentVersion!.versionNumber).toBe(1);
    await bank.addToAssessment(me, a.id, [item.id]);
    const snap1 = (await assessments.getForAuthor(me, a.id)).questions[0]!;
    expect(snap1.prompt).toBe('v1 prompt');
    const v1Id = snap1.bankVersionId;

    const v2 = await bank.newVersion(me, item.id, {
      type: 'short_text',
      prompt: 'v2 prompt',
      correctAnswers: ['b'],
    });
    expect(v2.versionNumber).toBe(2);
    // snapshot still v1 (immutable)
    expect((await assessments.getForAuthor(me, a.id)).questions[0]!.prompt).toBe('v1 prompt');

    // resync pulls the latest version onto the snapshot
    await bank.resyncQuestion(me, a.id, snap1.id);
    const snap2 = (await assessments.getForAuthor(me, a.id)).questions[0]!;
    expect(snap2.prompt).toBe('v2 prompt');
    expect(snap2.bankVersionId).not.toBe(v1Id);
  });

  it('pool draw is fixed-per-attempt (a second draw returns the same selection); two attempts are independent of equal count', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    // 6 candidate question ids; draw 3
    const candidates: string[] = Array.from({ length: 6 }, () => randomUUID());
    const poolId = randomUUID();
    await db.pool.create({
      data: { id: poolId, tenantId, authorId: me.accountId, name: 'P', drawCount: 3 },
    });
    const sub1 = randomUUID();
    const sub2 = randomUUID();

    const draw1a = await pools.drawForAttempt(tenantId, sub1, poolId, candidates, 3);
    const draw1b = await pools.drawForAttempt(tenantId, sub1, poolId, candidates, 3);
    expect(draw1a.selectedQuestionIds).toHaveLength(3);
    expect(draw1b.selectedQuestionIds).toEqual(draw1a.selectedQuestionIds); // fixed per attempt

    const draw2 = await pools.drawForAttempt(tenantId, sub2, poolId, candidates, 3);
    expect(draw2.selectedQuestionIds).toHaveLength(3); // equal count
    // every drawn id comes from the candidate set
    expect(draw2.selectedQuestionIds.every((q) => candidates.includes(q))).toBe(true);
  });

  it('rubric grade computes a weighted total, writes it to the submission, and is idempotent on re-grade', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Essay quiz');
    await assessments.setQuestions(me, a.id, [{ type: 'long_text', prompt: 'Discuss', points: 0 }]);
    await assessments.publish(me, a.id);
    const qs = (await assessments.getForAuthor(me, a.id)).questions;
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const sub = await submissions.submit(learner, a.id, {
      answers: [{ questionId: qs[0]!.id, response: ['my essay'] }],
    });

    const r = await rubrics.create(me, {
      name: 'Essay',
      criteria: [
        {
          label: 'Clarity',
          weight: 2,
          levels: [
            { label: 'Good', points: 4 },
            { label: 'Poor', points: 0 },
          ],
        },
        {
          label: 'Depth',
          weight: 1,
          levels: [
            { label: 'Good', points: 6 },
            { label: 'Poor', points: 0 },
          ],
        },
      ],
    });
    const data = (await rubrics.getData(tenantId, r.id))!;
    const sel = [
      { criterionId: data.criteria[0]!.id, levelId: data.criteria[0]!.levels[0]!.id }, // 4×2
      { criterionId: data.criteria[1]!.id, levelId: data.criteria[1]!.levels[0]!.id }, // 6×1
    ];

    const graded = await grading.rubricGrade(me, sub.id, { rubricId: r.id, selections: sel });
    expect(graded).toMatchObject({ score: 14, maxScore: 14, status: 'graded' });

    // re-grade with the same selections → exactly one RubricAssessment, unchanged grade
    const regraded = await grading.rubricGrade(me, sub.id, { rubricId: r.id, selections: sel });
    expect(regraded.score).toBe(14);
    const records = await db.rubricAssessment.count({
      where: { tenantId, submissionId: sub.id, rubricId: r.id },
    });
    expect(records).toBe(1); // overwrite, not append (INV-5)
    const scores = await db.rubricCriterionScore.count({ where: { tenantId } });
    expect(scores).toBe(2); // one per criterion (INV-6)
    const subRow = await db.submission.findFirst({ where: { id: sub.id } });
    expect(subRow?.score).toBe(14);
    expect(subRow?.status).toBe('graded');
  });

  it('auto-grade mixes partial-credit objective scoring with weighted questions', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Mixed');
    await assessments.setQuestions(me, a.id, [
      {
        type: 'mcq_multi',
        prompt: 'Pick',
        options: ['a', 'b', 'c'],
        correctAnswers: [0, 1, 2],
        points: 9,
        weight: 1,
      },
      { type: 'long_text', prompt: 'Essay', points: 0, weight: 1 }, // human-graded, excluded from auto
    ]);
    await assessments.publish(me, a.id);
    const qs = (await assessments.getForAuthor(me, a.id)).questions;
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const sub = await submissions.submit(learner, a.id, {
      answers: [
        { questionId: qs[0]!.id, response: [0, 1] }, // 2/3 of 9 = 6
        { questionId: qs[1]!.id, response: ['essay'] },
      ],
    });
    const graded = await grading.autoGrade(me, sub.id);
    expect(graded.score).toBe(6); // partial credit
    expect(graded.maxScore).toBe(9); // long_text excluded from the auto max
  });
});
