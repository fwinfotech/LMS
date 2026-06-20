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
import { GradingService } from '../grading/application/grading.service';
import { PrismaRubricAssessmentRepository } from '../grading/infrastructure/prisma-rubric-assessment.repository';
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { RubricsService } from '../rubrics/application/rubrics.service';
import { scoreRubric } from '../rubrics/domain/score-rubric';
import { PrismaRubricRepository } from '../rubrics/infrastructure/prisma-rubric.repository';
import { SubmissionsService } from '../submissions/application/submissions.service';
import { PrismaSubmissionRepository } from '../submissions/infrastructure/prisma-submission.repository';
import { PoolService } from './application/pool.service';
import { QuestionBankService } from './application/question-bank.service';
import {
  BankItemNotFoundError,
  PoolShortfallError,
  QuestionBankForbiddenError,
} from './domain/errors';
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
const bank = new QuestionBankService(new PrismaBankItemRepository(), assessments, ids, clock);
const pools = new PoolService(
  new PrismaPoolRepository(),
  new PrismaAttemptSelectionRepository(),
  assessments,
  ids,
  clock,
);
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

describe.skipIf(!hasTestDb)('044 question-bank / rubric safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('SNAPSHOT-IMMUTABLE-TO-BANK-EDITS: editing a bank item never changes an assessment that snapshotted it', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Quiz');

    const item = await bank.createItem(me, {
      type: 'short_text',
      prompt: 'Capital of France?',
      correctAnswers: ['Paris'],
      points: 5,
    });
    await bank.addToAssessment(me, a.id, [item.id]);
    const before = await assessments.getForAuthor(me, a.id);
    expect(before.questions).toHaveLength(1);
    expect(before.questions[0]!.prompt).toBe('Capital of France?');

    // edit the bank item — new immutable version
    await bank.newVersion(me, item.id, {
      type: 'short_text',
      prompt: 'TOTALLY DIFFERENT PROMPT',
      correctAnswers: ['Berlin'],
      points: 99,
    });

    // the assessment's snapshot is unchanged
    const after = await assessments.getForAuthor(me, a.id);
    expect(after.questions[0]!.prompt).toBe('Capital of France?');
    expect(after.questions[0]!.points).toBe(5);
    expect(after.questions[0]!.correctAnswers).toEqual(['Paris']);
  });

  it('RUBRIC-SCORE-BOUNDED: the weighted rubric grade is 0..max and equals the weighted level sum', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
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
    const data = await rubrics.getData(tenantId, r.id);
    expect(data).not.toBeNull();
    const c0 = data!.criteria[0]!;
    const c1 = data!.criteria[1]!;
    const { score, maxScore } = scoreRubric(data!, [
      { criterionId: c0.id, levelId: c0.levels[0]!.id }, // 4 × 2 = 8
      { criterionId: c1.id, levelId: c1.levels[1]!.id }, // 0 × 1 = 0
    ]);
    expect(maxScore).toBe(14); // 4×2 + 6×1
    expect(score).toBe(8);
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(maxScore);
  });

  it('NO-NEGATIVE-WITHOUT-OPT-IN: an all-wrong multi-select never scores below 0 by default', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Quiz');
    await assessments.setQuestions(me, a.id, [
      {
        type: 'mcq_multi',
        prompt: 'Pick the right ones',
        options: ['a', 'b', 'c', 'd'],
        correctAnswers: [0], // only 'a' correct
        points: 10,
      },
    ]);
    await assessments.publish(me, a.id);
    const qs = (await assessments.getForAuthor(me, a.id)).questions;
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const sub = await submissions.submit(learner, a.id, {
      answers: [{ questionId: qs[0]!.id, response: [1, 2, 3] }], // all wrong
    });
    const graded = await grading.autoGrade(me, sub.id);
    expect(graded.score).toBe(0); // floored — never negative without opt-in
    expect(graded.score!).toBeGreaterThanOrEqual(0);
  });

  it('POOL-SELECTION-RESPECTS-COUNT: configuring a pool drawing more than it holds is refused', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await ownedCourse(me);
    const a = await assessments.create(me, courseId, 'Pooled');
    // two items, tagged 'algebra'
    await bank.createItem(me, {
      type: 'true_false',
      prompt: 'Q1',
      correctAnswers: [1],
      tags: ['algebra'],
    });
    await bank.createItem(me, {
      type: 'true_false',
      prompt: 'Q2',
      correctAnswers: [1],
      tags: ['algebra'],
    });

    await expect(
      pools.configureSection(me, a.id, { selectorTag: 'algebra', name: 'P', drawCount: 5 }),
    ).rejects.toBeInstanceOf(PoolShortfallError);

    // drawing exactly what exists succeeds
    const ok = await pools.configureSection(me, a.id, {
      selectorTag: 'algebra',
      name: 'P',
      drawCount: 2,
    });
    expect(ok.eligibleCount).toBe(2);
    expect(ok.drawCount).toBe(2);
  });

  it('TENANT-ISOLATION: a bank item / rubric created in one org is invisible to another', async () => {
    const tenantA = randomUUID();
    const meA = instructor(tenantA);
    const item = await bank.createItem(meA, {
      type: 'short_text',
      prompt: 'secret',
      correctAnswers: ['x'],
    });
    const rubric = await rubrics.create(meA, {
      name: 'R',
      criteria: [{ label: 'c', levels: [{ label: 'l', points: 1 }] }],
    });

    const meB = instructor(randomUUID());
    // bank search in org B is empty
    const search = await bank.searchItems(meB, {});
    expect(search.items).toHaveLength(0);
    // editing org A's item from org B is a 404 (not found in org B)
    await expect(
      bank.newVersion(meB, item.id, { type: 'short_text', prompt: 'x', correctAnswers: ['y'] }),
    ).rejects.toBeInstanceOf(BankItemNotFoundError);
    // reading org A's rubric from org B is a 404
    await expect(rubrics.get(meB, rubric.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('OWNER-ONLY: a learner cannot author bank items (Art. V)', async () => {
    const tenantId = randomUUID();
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(
      bank.createItem(learner, { type: 'short_text', prompt: 'q', correctAnswers: ['a'] }),
    ).rejects.toBeInstanceOf(QuestionBankForbiddenError);
  });
});
