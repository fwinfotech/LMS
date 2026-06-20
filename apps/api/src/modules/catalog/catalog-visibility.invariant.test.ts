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
const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  { now: () => new Date() },
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(),
);
const config = loadSearchEngineConfig({});
const catalog = new CatalogService(new PostgresFtsSearchAdapter(config), config);
const indexer = new IndexApplyService(
  new PrismaIndexUpdateRepository(),
  new PostgresIndexerAdapter(),
  new PrismaCourseSourceAdapter(),
  { getRatingSignal: async () => ({ ratingAvg: null, ratingCount: 0 }) },
  config,
  { now: () => new Date() },
);
const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('catalog safety invariants (Art. IV)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('drafts are never indexed/listed and courses never cross organizations', async () => {
    const tenantA = randomUUID();
    const me = instructor(tenantA);
    await courses.create(me, { title: 'Hidden Draft', description: 'd' }); // never published

    await indexer.reindexAll(); // a draft is never indexed → never searchable
    expect((await catalog.searchCourses(me, { page: 1, limit: 50 })).total).toBe(0); // no drafts

    const published = await courses.create(me, { title: 'Open', description: 'd' });
    await courses.setSections(me, published.id, [{ title: 'S' }]);
    await courses.publish(me, published.id);
    await indexer.reindexAll();

    expect((await catalog.searchCourses(me, { page: 1, limit: 50 })).total).toBe(1);
    expect(
      (await catalog.searchCourses(instructor(randomUUID()), { page: 1, limit: 50 })).total,
    ).toBe(0);
  });
});
