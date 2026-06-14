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
import { EnrollmentsService } from './application/enrollments.service';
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
const enrollments = new EnrollmentsService(
  new PrismaEnrollmentRepository(),
  new PrismaCourseLookup(),
  new DefaultEntitlementAdapter(new EntitlementRegistry()),
  policy,
  ids,
  clock,
  audit,
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('enrollment safety invariants (Art. II/IV)', () => {
  const db = createTestClient();
  const publish = async (tenantId: string) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    return c.id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('ONE TENANT: an enrollment is scoped to exactly one org and invisible elsewhere', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const courseId = await publish(tenantA);
    const learner = randomUUID();
    await enrollments.enroll({ accountId: learner, tenantId: tenantA, role: 'learner' }, courseId);

    expect(await enrollments.isEnrolled(tenantA, learner, courseId)).toBe(true);
    expect(await enrollments.isEnrolled(tenantB, learner, courseId)).toBe(false);
  });

  it('IDEMPOTENT: repeated enrollment produces exactly one row', async () => {
    const tenantId = randomUUID();
    const courseId = await publish(tenantId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    await enrollments.enroll(learner, courseId);
    await enrollments.enroll(learner, courseId);
    expect(await db.enrollment.count({ where: { courseId, learnerId: learner.accountId } })).toBe(
      1,
    );
  });
});
