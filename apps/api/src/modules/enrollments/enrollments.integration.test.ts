import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import type { EntitlementPort } from '../auth/domain/ports';
import { DefaultEntitlementAdapter } from '../auth/infrastructure/default-entitlement.adapter';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EntitlementGuard } from '../entitlement/application/entitlement.guard';
import { EntitlementUnavailableError } from '../entitlement/domain/entitlement.errors';
import type {
  CourseAccessRequirementPort,
  FallbackGrantSignalPort,
} from '../entitlement/domain/ports';
import { PrismaCourseAccessRequirement } from '../entitlement/infrastructure/prisma-course-access-requirement';
import { RegistryProviderProbe } from '../entitlement/infrastructure/registry-provider-probe';
import { EnrollmentsService } from './application/enrollments.service';
import { CourseNotEnrollableError, EnrollForbiddenError } from './domain/errors';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from './infrastructure/prisma-enrollment.repository';

// A no-op fallback-grant signal for tests (the guard's signal/counter behavior is covered elsewhere).
const noopSignal: FallbackGrantSignalPort = { emitGrant: () => {} };
// A fake config so the test drives the fallback policy explicitly (no global env reads).
const fakeConfig = (nodeEnv: string, override?: 'allow' | 'deny') =>
  ({ nodeEnv, entitlementFallbackPolicy: override }) as never;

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
const enrollRepo = new PrismaEnrollmentRepository();
const lookup = new PrismaCourseLookup();
const make = (
  entitlement: EntitlementPort = new DefaultEntitlementAdapter(new EntitlementRegistry()),
) => new EnrollmentsService(enrollRepo, lookup, entitlement, policy, ids, clock, audit);
const enrollments = make();

// Build a guard-backed enrollments service (the real production wiring): the 035 guard is bound onto the
// ENTITLEMENT port and consulted by enroll().
const access = new PrismaCourseAccessRequirement();
const makeGuarded = (
  registry: EntitlementRegistry,
  nodeEnv: string,
  override?: 'allow' | 'deny',
  courseAccess: CourseAccessRequirementPort = access,
) => {
  const guard = new EntitlementGuard(
    courseAccess,
    new RegistryProviderProbe(registry),
    noopSignal,
    fakeConfig(nodeEnv, override),
  );
  return make(guard);
};

const markPaid = async (db: ReturnType<typeof createTestClient>, courseId: string) => {
  await db.course.update({ where: { id: courseId }, data: { accessRequirement: 'paid' } });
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

const publishedCourse = async (tenantId: string) => {
  const me = instructor(tenantId);
  const c = await courses.create(me, { title: 'C', description: 'd' });
  await courses.setSections(me, c.id, [{ title: 'S' }]);
  await courses.publish(me, c.id);
  return c.id;
};

describe.skipIf(!hasTestDb)('enrollments (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('self-enrolls in a published course and is idempotent (Art. II)', async () => {
    const tenantId = randomUUID();
    const courseId = await publishedCourse(tenantId);
    const learner = learnerOf(tenantId);

    const first = await enrollments.enroll(learner, courseId);
    expect(first.status).toBe('active');
    const second = await enrollments.enroll(learner, courseId);
    expect(second.id).toBe(first.id);
    expect(await db.enrollment.count({ where: { courseId, learnerId: learner.accountId } })).toBe(
      1,
    );
  });

  it('refuses enrollment in an unpublished/unknown course', async () => {
    const tenantId = randomUUID();
    const learner = learnerOf(tenantId);
    await expect(enrollments.enroll(learner, randomUUID())).rejects.toBeInstanceOf(
      CourseNotEnrollableError,
    );
  });

  it('honors the entitlement gate (008 port, 029 fills it)', async () => {
    const tenantId = randomUUID();
    const courseId = await publishedCourse(tenantId);
    const learner = learnerOf(tenantId);
    // A provider answering "no" surfaces the distinct ENTITLEMENT_UNAVAILABLE code (re-coded by 035).
    const denied = make({ isAllowed: async () => false });
    await expect(denied.enroll(learner, courseId)).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
  });

  it('035: deny mode + no provider → a PAID course is refused ENTITLEMENT_UNAVAILABLE, a FREE course enrolls', async () => {
    const tenantId = randomUUID();
    const paidCourse = await publishedCourse(tenantId);
    const freeCourse = await publishedCourse(tenantId);
    await markPaid(db, paidCourse);
    const learner = learnerOf(tenantId);
    // No resolver registered in this registry → fallback applies; deny mode is forced.
    const guarded = makeGuarded(new EntitlementRegistry(), 'production', 'deny');

    await expect(guarded.enroll(learner, paidCourse)).rejects.toBeInstanceOf(
      EntitlementUnavailableError,
    );
    const free = await guarded.enroll(learner, freeCourse); // free is never constrained
    expect(free.status).toBe('active');
  });

  it('035: allow mode + no provider → a PAID course enrolls (today’s behavior)', async () => {
    const tenantId = randomUUID();
    const paidCourse = await publishedCourse(tenantId);
    await markPaid(db, paidCourse);
    const learner = learnerOf(tenantId);
    const guarded = makeGuarded(new EntitlementRegistry(), 'development', 'allow');
    const enrolled = await guarded.enroll(learner, paidCourse);
    expect(enrolled.status).toBe('active');
  });

  it('035: a registered provider WINS — the guard defers to it, deny mode notwithstanding', async () => {
    const tenantId = randomUUID();
    const paidCourse = await publishedCourse(tenantId);
    await markPaid(db, paidCourse);
    const learner = learnerOf(tenantId);
    const registry = new EntitlementRegistry();
    registry.register(async () => true); // 029-style resolver grants this learner
    const guarded = makeGuarded(registry, 'production', 'deny'); // would deny via fallback, but provider wins
    const enrolled = await guarded.enroll(learner, paidCourse);
    expect(enrolled.status).toBe('active');
  });

  it('an admin can enroll a learner; a learner cannot enroll someone else', async () => {
    const tenantId = randomUUID();
    const courseId = await publishedCourse(tenantId);
    const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
    const target = randomUUID();
    const result = await enrollments.enroll(admin, courseId, target);
    expect(result.learnerId).toBe(target);

    const learner = learnerOf(tenantId);
    await expect(enrollments.enroll(learner, courseId, randomUUID())).rejects.toBeInstanceOf(
      EnrollForbiddenError,
    );
  });

  it('withdraw then re-enroll reactivates the same enrollment', async () => {
    const tenantId = randomUUID();
    const courseId = await publishedCourse(tenantId);
    const learner = learnerOf(tenantId);
    const first = await enrollments.enroll(learner, courseId);
    await enrollments.withdraw(learner, courseId);
    expect(await enrollments.isEnrolled(tenantId, learner.accountId, courseId)).toBe(false);
    const again = await enrollments.enroll(learner, courseId);
    expect(again.id).toBe(first.id);
    expect(await enrollments.isEnrolled(tenantId, learner.accountId, courseId)).toBe(true);
  });
});
