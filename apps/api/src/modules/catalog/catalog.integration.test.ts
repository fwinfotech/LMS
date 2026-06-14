import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { CatalogService } from './application/catalog.service';
import { PostgresSearchAdapter } from './infrastructure/postgres-search.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  clock,
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(), // empty registry → publish needs only the base rule
);
const catalog = new CatalogService(new PostgresSearchAdapter());
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

const publishCourse = async (me: Principal, title: string) => {
  const c = await courses.create(me, { title, description: `About ${title}` });
  await courses.setSections(me, c.id, [{ title: 'S' }]);
  await courses.publish(me, c.id);
  return c;
};

describe.skipIf(!hasTestDb)('catalog (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('lists only published courses, filterable by query, tenant-scoped', async () => {
    const me = instructor(randomUUID());
    await publishCourse(me, 'Algebra Basics');
    await courses.create(me, { title: 'Secret Draft', description: 'wip' }); // draft, not published

    const all = await catalog.searchCourses(me, { page: 1, limit: 50 });
    expect(all.items.map((c) => c.title)).toEqual(['Algebra Basics']); // draft excluded

    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'algebra' })).total).toBe(1);
    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'zzz' })).total).toBe(0);

    const other = instructor(randomUUID());
    expect((await catalog.searchCourses(other, { page: 1, limit: 50 })).total).toBe(0); // tenant isolation
  });
});
