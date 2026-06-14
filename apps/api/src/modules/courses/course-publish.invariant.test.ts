import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from './application/course-content.registry';
import { CoursesService } from './application/courses.service';
import {
  CourseNotFoundError,
  CourseNotPublishableError,
  NotCourseOwnerError,
} from './domain/errors';
import { PrismaCourseRepository } from './infrastructure/prisma-courses.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  { uuid: () => randomUUID() },
  { now: () => new Date() },
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(),
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('course safety invariants (Art. II/IV/V)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('NO PUBLISH WITHOUT CONTENT: an incomplete course stays draft and emits no announcement', async () => {
    const me = instructor(randomUUID());
    const c = await courses.create(me, { title: 'Incomplete', description: '' });

    await expect(courses.publish(me, c.id)).rejects.toBeInstanceOf(CourseNotPublishableError);

    const row = await db.course.findFirst({ where: { id: c.id } });
    expect(row?.lifecycleState).toBe('draft');
    expect(row?.publishedAt).toBeNull();
    expect(await db.outboxEvent.count({ where: { eventType: 'CoursePublished' } })).toBe(0);
  });

  it('courses are invisible across organizations (Art. IV)', async () => {
    const c = await courses.create(instructor(randomUUID()), { title: 'A', description: 'd' });
    await expect(courses.get(instructor(randomUUID()), c.id)).rejects.toBeInstanceOf(
      CourseNotFoundError,
    );
  });

  it('a non-owning instructor cannot author or publish a course (Art. V)', async () => {
    const tenantId = randomUUID();
    const owner = instructor(tenantId);
    const c = await courses.create(owner, { title: 'Owned', description: 'd' });
    await courses.setSections(owner, c.id, [{ title: 'S' }]);

    const stranger = instructor(tenantId); // same org, not the owner
    await expect(courses.update(stranger, c.id, { title: 'Hijack' })).rejects.toBeInstanceOf(
      NotCourseOwnerError,
    );
    await expect(courses.publish(stranger, c.id)).rejects.toBeInstanceOf(NotCourseOwnerError);
  });
});
