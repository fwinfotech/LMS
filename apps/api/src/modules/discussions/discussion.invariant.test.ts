import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';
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
import { DiscussionSettingsService } from './application/discussion-settings.service';
import { DiscussionsService } from './application/discussions.service';
import { MentionParser } from './application/mention-parser';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from './infrastructure/prisma-post.repository';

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
const discussions = new DiscussionsService(
  enrollments,
  ids,
  clock,
  {
    isAllowed: async () => true, // 035: default-allow entitlement; deny-mode gating covered in the entitlement-gate test
  },
  new PrismaPostRepository(),
  new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
  new MentionParser({ resolve: async () => [] }), // no mentions in these access/isolation cases
  audit,
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('discussions (access + isolation)', () => {
  const db = createTestClient();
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

  it('owner posts; enrolled learner participates; an outsider is refused; announcements are staff-only', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);

    const thread = await discussions.createThread(me, courseId, {
      title: 'Welcome',
      body: 'Hi all',
    });
    expect(thread.kind).toBe('thread');

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(
      discussions.addPost(learner, courseId, thread.id, 'me too'),
    ).rejects.toBeInstanceOf(ForbiddenError); // not enrolled
    await enrollments.enroll(learner, courseId);
    await discussions.addPost(learner, courseId, thread.id, 'me too');
    expect((await discussions.listThreadTree(learner, courseId, thread.id)).items).toHaveLength(2);

    // learners cannot post announcements
    await expect(
      discussions.createThread(learner, courseId, { title: 'A', body: 'b', kind: 'announcement' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('discussions never cross organizations (Art. IV)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    await discussions.createThread(me, courseId, { title: 'T', body: 'b' });
    await expect(discussions.listThreads(instructor(randomUUID()), courseId)).rejects.toThrow();
  });
});
