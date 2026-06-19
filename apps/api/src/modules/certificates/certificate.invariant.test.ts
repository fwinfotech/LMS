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
import { LessonsService } from '../lessons/application/lessons.service';
import { CourseReader } from '../lessons/infrastructure/course-reader';
import { AllAssetsAvailable, NoCompletions } from '../lessons/infrastructure/default-adapters';
import { PrismaLessonRepository } from '../lessons/infrastructure/prisma-lessons.repository';
import { ProgressService } from '../progress/application/progress.service';
import {
  CourseCompletionAdapter,
  PrismaCourseCompletionRepository,
} from '../progress/infrastructure/prisma-course-completion.repository';
import {
  PrismaCompletionRepository,
  PrismaPublishedLessonLookup,
} from '../progress/infrastructure/prisma-progress.repository';
import { CertificatesService } from './application/certificates.service';
import { CertificateNotEarnedError } from './domain/certificate';
import { PrismaCertificateRepository } from './infrastructure/prisma-certificate.repository';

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
const lessons = new LessonsService(
  new PrismaLessonRepository(),
  new AllAssetsAvailable(),
  new NoCompletions(),
  courses,
  new CourseReader(),
  ids,
  clock,
  { isAllowed: async () => true }, // 035: default-allow entitlement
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
const completionRepo = new PrismaCourseCompletionRepository();
const progress = new ProgressService(
  new PrismaCompletionRepository(),
  new PrismaPublishedLessonLookup(),
  enrollments,
  ids,
  clock,
  completionRepo,
);
const certificates = new CertificatesService(
  new PrismaCertificateRepository(),
  progress,
  policy,
  ids,
  clock,
  audit,
  new CourseCompletionAdapter(completionRepo),
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('certificate safety invariants (Art. II — GATE)', () => {
  const db = createTestClient();
  const setup = async (tenantId: string) => {
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    const sectionId = (await courses.get(me, c.id)).sections[0]!.id;
    const l = await lessons.createLesson(me, c.id, sectionId, { title: 'L' });
    await lessons.setBlocks(me, c.id, l.id, [{ kind: 'text', text: 'x' }]);
    await lessons.publishLesson(me, c.id, l.id);
    await courses.publish(me, c.id);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, c.id);
    return { courseId: c.id, lessonId: l.id, learner };
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('NO CERT BEFORE COMPLETION: issuance is refused until the course is complete', async () => {
    const tenantId = randomUUID();
    const { courseId, lessonId, learner } = await setup(tenantId);

    await expect(certificates.issue(learner, courseId)).rejects.toBeInstanceOf(
      CertificateNotEarnedError,
    );

    await progress.recordCompletion(learner, courseId, lessonId); // now 100%
    const cert = await certificates.issue(learner, courseId);
    expect(cert.status).toBe('issued');
    expect(cert.serial).toHaveLength(24);

    // idempotent
    expect((await certificates.issue(learner, courseId)).id).toBe(cert.id);

    // public verification reflects issued → revoked
    expect((await certificates.verify(cert.serial)).valid).toBe(true);
    const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
    await certificates.revoke(admin, cert.id, 'issued in error');
    expect((await certificates.verify(cert.serial)).valid).toBe(false);
  });

  it('verification of an unknown serial is simply not valid (non-enumerable)', async () => {
    expect(await certificates.verify('deadbeef')).toEqual({ valid: false });
  });
});
