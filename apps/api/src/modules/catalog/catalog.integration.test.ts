import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { CatalogService } from './application/catalog.service';
import { IndexApplyService } from './application/index-apply.service';
import { loadSearchEngineConfig } from './catalog.config';
import { PostgresFtsSearchAdapter } from './infrastructure/postgres-fts-search.adapter';
import { PostgresIndexerAdapter } from './infrastructure/postgres-indexer.adapter';
import { PrismaCourseSourceAdapter } from './infrastructure/prisma-course-source.adapter';
import { PrismaIndexUpdateRepository } from './infrastructure/prisma-index-update.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  clock,
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(),
);
const config = loadSearchEngineConfig({});
const catalog = new CatalogService(new PostgresFtsSearchAdapter(config), config);

// Unrated-course rating signal (no reviews seeded here → neutral, FR-008).
const neutralRatings = {
  getRatingSignal: async () => ({ ratingAvg: null as number | null, ratingCount: 0 }),
};
const indexer = new IndexApplyService(
  new PrismaIndexUpdateRepository(),
  new PostgresIndexerAdapter(),
  new PrismaCourseSourceAdapter(),
  neutralRatings,
  config,
  clock,
);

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

describe.skipIf(!hasTestDb)('catalog (integration) — Postgres FTS behind SearchPort', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('lists only published, indexed courses, filterable by query, tenant-scoped', async () => {
    const me = instructor(randomUUID());
    await publishCourse(me, 'Algebra Basics');
    await courses.create(me, { title: 'Secret Draft', description: 'wip' }); // draft, not published

    // Async indexing off the request path: only after the indexer seeds the index does search reflect it.
    await indexer.reindexAll();

    const all = await catalog.searchCourses(me, { page: 1, limit: 50 });
    expect(all.items.map((c) => c.title)).toEqual(['Algebra Basics']); // draft excluded (never indexed)

    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'algebra' })).total).toBe(1);
    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'zzz' })).total).toBe(0);

    const other = instructor(randomUUID());
    expect((await catalog.searchCourses(other, { page: 1, limit: 50 })).total).toBe(0); // tenant isolation
  });

  it('finds a typo-d query via trigram and returns facet counts when requested', async () => {
    const me = instructor(randomUUID());
    await publishCourse(me, 'React Fundamentals');
    await indexer.reindexAll();

    const typo = await catalog.searchCourses(me, { page: 1, limit: 50, q: 'reactt' });
    expect(typo.items.map((c) => c.title)).toContain('React Fundamentals');

    const faceted = await catalog.searchCourses(me, { page: 1, limit: 50, facets: true });
    expect(faceted.facets).toBeDefined();
  });
});
