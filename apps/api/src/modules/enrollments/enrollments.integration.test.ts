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
import { EnrollmentsService } from './application/enrollments.service';
import {
  CourseNotEnrollableError,
  EnrollForbiddenError,
  EntitlementDeniedError,
} from './domain/errors';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from './infrastructure/prisma-enrollment.repository';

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
    const denied = make({ isAllowed: async () => false });
    await expect(denied.enroll(learner, courseId)).rejects.toBeInstanceOf(EntitlementDeniedError);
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
