import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../config/app-config.service';
import { AssessmentsService } from '../assessments/application/assessments.service';
import { PrismaAssessmentRepository } from '../assessments/infrastructure/prisma-assessment.repository';
import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import type { EntitlementPort } from '../auth/domain/ports';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { DiscussionSettingsService } from '../discussions/application/discussion-settings.service';
import { DiscussionsService } from '../discussions/application/discussions.service';
import { MentionParser } from '../discussions/application/mention-parser';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from '../discussions/infrastructure/prisma-post.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { EntitlementGuard } from './application/entitlement.guard';
import { EntitlementUnavailableError } from './domain/entitlement.errors';
import type { FallbackPolicy } from './domain/entitlement-decision';
import { EntitlementRequiredError } from './domain/resolver-errors';
import { PrismaCourseAccessRequirement } from './infrastructure/prisma-course-access-requirement';
import { RegistryProviderProbe } from './infrastructure/registry-provider-probe';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

/**
 * Mutable config so a single test can flip the entitlement fallback policy mid-run (the real exploit:
 * enroll under allow, then an operator flips ENTITLEMENT_FALLBACK_POLICY=deny). nodeEnv stays
 * 'development' so the env default is allow; the override drives the flip.
 */
const mutableConfig = (): { config: AppConfigService; setPolicy: (p?: FallbackPolicy) => void } => {
  const state: { nodeEnv: string; entitlementFallbackPolicy?: FallbackPolicy } = {
    nodeEnv: 'development',
  };
  return {
    config: state as unknown as AppConfigService,
    setPolicy: (p) => {
      state.entitlementFallbackPolicy = p;
    },
  };
};

const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);

const buildStack = (entitlement: EntitlementPort) => {
  const enrollments = new EnrollmentsService(
    new PrismaEnrollmentRepository(),
    new PrismaCourseLookup(),
    entitlement, // the rebound 035 guard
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
    entitlement,
  );
  const discussions = new DiscussionsService(
    enrollments,
    ids,
    clock,
    entitlement, // the rebound 035 guard — its deny-mode refusal must still gate discussion participation
    new PrismaPostRepository(),
    new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
    new MentionParser({ resolve: async () => [] }),
    audit,
  );
  return { enrollments, assessments, discussions };
};

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});
const learnerOf = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'learner',
});

describe.skipIf(!hasTestDb)(
  'entitlement content-access gate (035 — Finding 1/2 regression)',
  () => {
    const db = createTestClient();

    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    const publishedCourse = async (me: Principal, requirement: 'free' | 'paid') => {
      const c = await courses.create(me, { title: 'C', description: 'd' });
      await courses.setSections(me, c.id, [{ title: 'S' }]);
      await courses.publish(me, c.id);
      if (requirement === 'paid') await courses.setAccessRequirement(me, c.id, 'paid');
      return c.id;
    };

    const publishedQuiz = async (
      assessments: AssessmentsService,
      me: Principal,
      courseId: string,
    ) => {
      const a = await assessments.create(me, courseId, 'Quiz');
      await assessments.setQuestions(me, a.id, [
        { type: 'mcq_single', prompt: 'Q', options: ['a', 'b'], correctAnswers: [1] },
      ]);
      await assessments.publish(me, a.id);
      return a.id;
    };

    it('FINDING 1: a learner enrolled in a PAID course under allow-mode is denied content once fallback flips to deny; free course stays open', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const { config, setPolicy } = mutableConfig();
      const guard = new EntitlementGuard(
        new PrismaCourseAccessRequirement(),
        new RegistryProviderProbe(new EntitlementRegistry()), // no provider → fallback governs
        { emitGrant: () => {} },
        config,
      );
      const { enrollments, assessments, discussions } = buildStack(guard);

      const paidCourse = await publishedCourse(me, 'paid');
      const freeCourse = await publishedCourse(me, 'free');
      const paidQuiz = await publishedQuiz(assessments, me, paidCourse);
      const freeQuiz = await publishedQuiz(assessments, me, freeCourse);
      const paidThread = await discussions.createThread(me, paidCourse, { title: 'P', body: 'b' });
      const freeThread = await discussions.createThread(me, freeCourse, { title: 'F', body: 'b' });

      const learner = learnerOf(tenantId);

      // allow-mode (dev default): the learner self-enrolls and a durable enrollment row is written.
      setPolicy(undefined); // env default in development → allow
      await enrollments.enroll(learner, paidCourse);
      await enrollments.enroll(learner, freeCourse);
      // sanity: content is reachable while allow-mode holds
      await assessments.getForLearner(learner, paidQuiz);
      await discussions.addPost(learner, paidCourse, paidThread.id, 'while allowed');

      // The operator flips the fallback to deny. The enrollment rows persist (isEnrolled stays true),
      // but every content read MUST now consult the live guard and fail closed for the PAID course.
      setPolicy('deny');

      // assessment take (quiz-question delivery)
      await expect(assessments.getForLearner(learner, paidQuiz)).rejects.toBeInstanceOf(
        EntitlementUnavailableError,
      );
      // discussions participation (read + post)
      await expect(
        discussions.listThreadTree(learner, paidCourse, paidThread.id),
      ).rejects.toBeInstanceOf(EntitlementUnavailableError);
      await expect(
        discussions.addPost(learner, paidCourse, paidThread.id, 'after deny'),
      ).rejects.toBeInstanceOf(EntitlementUnavailableError);

      // The FREE course remains fully accessible in deny-mode.
      await assessments.getForLearner(learner, freeQuiz);
      await discussions.addPost(learner, freeCourse, freeThread.id, 'free stays open');
      expect(
        (await discussions.listThreadTree(learner, freeCourse, freeThread.id)).items.length,
      ).toBeGreaterThan(0);
    });

    it('FINDING 1: a submission attempt on a paid course inherits the gate once fallback flips to deny', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const { config, setPolicy } = mutableConfig();
      const guard = new EntitlementGuard(
        new PrismaCourseAccessRequirement(),
        new RegistryProviderProbe(new EntitlementRegistry()),
        { emitGrant: () => {} },
        config,
      );
      const { enrollments, assessments } = buildStack(guard);

      // SubmissionsService delegates its gate to AssessmentsService.getForLearner, so the deny propagates
      // transitively — assert via getForLearner (the exact method submit() awaits before accepting answers).
      const paidCourse = await publishedCourse(me, 'paid');
      const paidQuiz = await publishedQuiz(assessments, me, paidCourse);

      const learner = learnerOf(tenantId);
      setPolicy(undefined);
      await enrollments.enroll(learner, paidCourse);
      await assessments.getForLearner(learner, paidQuiz); // reachable while allowed

      setPolicy('deny');
      // The submission path begins with `await this.assessments.getForLearner(...)`, which now throws.
      await expect(assessments.getForLearner(learner, paidQuiz)).rejects.toBeInstanceOf(
        EntitlementUnavailableError,
      );
    });

    it('FINDING 2: a course paywalled via a provider but left at default accessRequirement=free denies an unpaid buyer; allows once entitled', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const { config } = mutableConfig();

      // A provider IS present and refuses the buyer (029's resolver: unpaid → false), while the course's
      // accessRequirement stays at the default 'free' (billing.setProduct never sets it). The guard MUST
      // defer to the provider and deny — a free-first short-circuit would wrongly admit the buyer.
      const entitled = new Set<string>(); // courseId(s) the buyer holds
      const registry = new EntitlementRegistry();
      registry.register(async (_t, _a, resource) => entitled.has(resource));

      const guard = new EntitlementGuard(
        new PrismaCourseAccessRequirement(),
        new RegistryProviderProbe(registry),
        { emitGrant: () => {} },
        config,
      );
      const { enrollments, assessments } = buildStack(guard);

      // default accessRequirement = 'free' (we do NOT call setAccessRequirement)
      const course = await publishedCourse(me, 'free');
      const quiz = await publishedQuiz(assessments, me, course);
      const buyer = learnerOf(tenantId);

      // Unpaid: provider wins over the 'free' marking → enrollment AND content denied. A provider
      // (resolver) deny now carries the distinct ENTITLEMENT_REQUIRED code (039).
      await expect(enrollments.enroll(buyer, course)).rejects.toBeInstanceOf(
        EntitlementRequiredError,
      );

      // Entitle the buyer (029 settles a payment), then both enrollment and content succeed.
      entitled.add(course);
      await enrollments.enroll(buyer, course);
      const take = await assessments.getForLearner(buyer, quiz);
      expect(take.id).toBe(quiz);
    });
  },
);
