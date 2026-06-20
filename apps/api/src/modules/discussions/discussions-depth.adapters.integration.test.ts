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
import {
  CourseMentionResolverAdapter,
  EnrollmentDmContactabilityAdapter,
} from './infrastructure/discussions-adapters';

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

const contactability = new EnrollmentDmContactabilityAdapter();
const mentionResolver = new CourseMentionResolverAdapter();

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('049 contactability + mention adapters integration', () => {
  const db = createTestClient();

  const seedAccount = async (tenantId: string, displayName: string) => {
    const id = randomUUID();
    await db.account.create({
      data: {
        id,
        tenantId,
        email: `${id}@x.io`,
        passwordHash: 'x',
        status: 'active',
        emailVerified: true,
      },
    });
    await db.userProfile.create({
      data: { id: randomUUID(), tenantId, accountId: id, displayName },
    });
    return id;
  };

  const publishedCourse = async (me: Principal) => {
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

  it('share_course permits co-enrolled learners and learner↔owning-instructor; refuses a stranger (fail-closed)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const a: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    const b: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(a, courseId);
    await enrollments.enroll(b, courseId);

    // co-enrolled learners can message each other
    expect(
      await contactability.canMessage(tenantId, a.accountId, b.accountId, 'share_course'),
    ).toBe(true);
    // a learner can message the owning instructor of their course
    expect(
      await contactability.canMessage(tenantId, a.accountId, me.accountId, 'share_course'),
    ).toBe(true);
    // a stranger sharing no course is refused (fail-closed)
    const stranger = randomUUID();
    expect(await contactability.canMessage(tenantId, a.accountId, stranger, 'share_course')).toBe(
      false,
    );
    // org scope permits any same-tenant pair
    expect(await contactability.canMessage(tenantId, a.accountId, stranger, 'org')).toBe(true);
  });

  it('mention resolver returns only course-eligible accounts, matched by normalized displayName (INV-11)', async () => {
    const tenantId = randomUUID();
    const ownerId = await seedAccount(tenantId, 'Jane Doe');
    const me: Principal = { accountId: ownerId, tenantId, role: 'instructor' };
    const courseId = await publishedCourse(me);
    const learnerId = await seedAccount(tenantId, 'Bob Smith');
    await enrollments.enroll({ accountId: learnerId, tenantId, role: 'learner' }, courseId);
    const outsiderId = await seedAccount(tenantId, 'Mallory Out');

    const resolved = await mentionResolver.resolve(tenantId, courseId, [
      'janedoe', // owner — eligible
      'bobsmith', // enrolled learner — eligible
      'malloryout', // not a course participant — dropped
      'nobody', // no such handle — dropped
    ]);
    expect(new Set(resolved)).toEqual(new Set([ownerId, learnerId]));
    expect(resolved).not.toContain(outsiderId);
  });
});
