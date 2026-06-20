import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../../auth/infrastructure/default-entitlement.adapter';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../../enrollments/infrastructure/prisma-enrollment.repository';
import { ProgramsService } from '../application/programs.service';
import { VerifyCredentialService } from '../application/verify-credential.service';
import { ProgramForbiddenError, ProgramNotPublishableError } from '../domain/errors';
import { PrismaProgramRepository } from '../infrastructure/prisma-program.repository';
import { PrismaProgramCredentialRepository } from '../infrastructure/prisma-program-credential.repository';
import { PrismaProgramEnrollmentRepository } from '../infrastructure/prisma-program-enrollment.repository';
import {
  CourseCompletionAdapter,
  CourseLookupAdapter,
  EnrollmentGrantAdapter,
} from '../infrastructure/program-adapters';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

const enrollments = new EnrollmentsService(
  new PrismaEnrollmentRepository(),
  new PrismaCourseLookup(),
  new DefaultEntitlementAdapter(new EntitlementRegistry()),
  policy,
  ids,
  clock,
  audit,
);
const programs = new ProgramsService(
  new PrismaProgramRepository(),
  new PrismaProgramEnrollmentRepository(),
  new PrismaProgramCredentialRepository(),
  new CourseLookupAdapter(),
  new CourseCompletionAdapter(),
  new EnrollmentGrantAdapter(enrollments),
  policy,
  ids,
  clock,
  audit,
);
const verify = new VerifyCredentialService(new PrismaProgramCredentialRepository());

describe.skipIf(!hasTestDb)('051 programs e2e (service against Postgres)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const author = (tenantId: string): Principal => ({
    accountId: randomUUID(),
    tenantId,
    role: 'instructor',
  });

  /** Create two PUBLISHED courses in the tenant (member validation only checks published+same-tenant). */
  const publishedCourses = async (me: Principal): Promise<[string, string]> => {
    const a = randomUUID();
    const b = randomUUID();
    await db.course.createMany({
      data: [
        {
          id: a,
          tenantId: me.tenantId,
          ownerId: me.accountId,
          slug: `a-${a.slice(0, 8)}`,
          title: 'Course A',
          lifecycleState: 'published',
        },
        {
          id: b,
          tenantId: me.tenantId,
          ownerId: me.accountId,
          slug: `b-${b.slice(0, 8)}`,
          title: 'Course B',
          lifecycleState: 'published',
        },
      ],
    });
    return [a, b];
  };

  it('full authoring → publish → enroll → progress → credential flow', async () => {
    const tenantId = randomUUID();
    const me = author(tenantId);
    const [c1, c2] = await publishedCourses(me);

    // Author the program: c1 → c2 (c2 requires c1), one competency on c1.
    const p = await programs.create(me, { title: 'Track' });
    await programs.setMembers(me, p.id, [{ courseId: c1 }, { courseId: c2 }]);
    await programs.setPrerequisites(me, p.id, [{ courseId: c2, requiresCourseId: c1 }]);
    await programs.setCompetencies(me, p.id, [{ name: 'Data', courseIds: [c1] }]);
    const published = await programs.publish(me, p.id);
    expect(published.lifecycleState).toBe('published');
    expect(await db.outboxEvent.count({ where: { tenantId, eventType: 'ProgramPublished' } })).toBe(
      1,
    );

    // Learner enrolls — only c1 (no prereq) is granted; c2 stays gated.
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await programs.enroll(learner, p.id);
    await programs.enroll(learner, p.id); // idempotent
    expect(
      await db.programEnrollment.count({
        where: { tenantId, programId: p.id, learnerId: learner.accountId },
      }),
    ).toBe(1);
    expect(
      await db.enrollment.count({
        where: { tenantId, learnerId: learner.accountId, courseId: c1 },
      }),
    ).toBe(1);
    expect(
      await db.enrollment.count({
        where: { tenantId, learnerId: learner.accountId, courseId: c2 },
      }),
    ).toBe(0);

    // Progress at 0%, next is c1.
    let progress = await programs.getProgress(learner, p.id);
    expect(progress).toMatchObject({
      percentage: 0,
      completedRequired: 0,
      totalRequired: 2,
      nextCourseId: c1,
    });

    // Complete c1 (latch) → progress 50%, next c2, competency earned.
    await db.courseCompletion.create({
      data: {
        id: randomUUID(),
        tenantId,
        learnerId: learner.accountId,
        courseId: c1,
        completedAt: new Date(),
      },
    });
    progress = await programs.getProgress(learner, p.id);
    expect(progress.percentage).toBe(50);
    expect(progress.nextCourseId).toBe(c2);
    expect(progress.earnedCompetencyIds).toHaveLength(1);

    // Complete c2 → evaluateCompletion issues exactly one credential.
    await db.courseCompletion.create({
      data: {
        id: randomUUID(),
        tenantId,
        learnerId: learner.accountId,
        courseId: c2,
        completedAt: new Date(),
      },
    });
    await programs.evaluateCompletion(tenantId, learner.accountId, c2);
    const mine = await programs.getMyCredentials(learner);
    expect(mine).toHaveLength(1);

    // Public verification of the serial.
    const cred = await db.programCredential.findFirstOrThrow({
      where: { tenantId, programId: p.id },
    });
    const v = await verify.verifyBySerial(cred.serial);
    expect(v).toEqual({ valid: true, programId: p.id, issuedAt: cred.issuedAt.toISOString() });
    expect(await verify.verifyBySerial('unknown')).toEqual({ valid: false });
  });

  it('publish refuses an empty / un-titled program (409)', async () => {
    const me = author(randomUUID());
    const p = await programs.create(me, { title: 'Track' });
    await expect(programs.publish(me, p.id)).rejects.toBeInstanceOf(ProgramNotPublishableError);
  });

  it('a same-tenant non-owner instructor cannot manage another instructor’s program (403)', async () => {
    const tenantId = randomUUID();
    const me = author(tenantId);
    const p = await programs.create(me, { title: 'Track' });
    const otherInstructor: Principal = { accountId: randomUUID(), tenantId, role: 'instructor' };
    await expect(programs.update(otherInstructor, p.id, { title: 'x' })).rejects.toBeInstanceOf(
      ProgramForbiddenError,
    );
  });

  it('TENANT-ISOLATION: a foreign-tenant actor cannot see/manage the program (refused)', async () => {
    const me = author(randomUUID());
    const p = await programs.create(me, { title: 'Track' });
    const intruder: Principal = {
      accountId: randomUUID(),
      tenantId: randomUUID(),
      role: 'org_admin',
    };
    // Cross-tenant lookup finds nothing → refused (404, never leaks the resource cross-tenant).
    await expect(programs.update(intruder, p.id, { title: 'x' })).rejects.toThrow();
  });

  it('a not-enrolled learner cannot read program progress (403)', async () => {
    const tenantId = randomUUID();
    const me = author(tenantId);
    const [c1] = await publishedCourses(me);
    const p = await programs.create(me, { title: 'Track' });
    await programs.setMembers(me, p.id, [{ courseId: c1 }]);
    await programs.publish(me, p.id);
    const stranger: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(programs.getProgress(stranger, p.id)).rejects.toBeInstanceOf(
      ProgramForbiddenError,
    );
  });

  it('TENANT-ISOLATION: a member course from another tenant is refused (409)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const [foreignCourse] = await publishedCourses(author(tenantB));
    const me = author(tenantA);
    const p = await programs.create(me, { title: 'Track' });
    await expect(programs.setMembers(me, p.id, [{ courseId: foreignCourse }])).rejects.toThrow(); // MemberNotEligibleError — tenant-scoped lookup finds nothing
  });
});
