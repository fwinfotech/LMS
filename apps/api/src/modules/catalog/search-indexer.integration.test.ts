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
import { SearchIndexingService } from './application/search-indexing.service';
import { loadSearchEngineConfig } from './catalog.config';
import { PostgresFtsSearchAdapter } from './infrastructure/postgres-fts-search.adapter';
import { PostgresIndexerAdapter } from './infrastructure/postgres-indexer.adapter';
import { PrismaCourseSourceAdapter } from './infrastructure/prisma-course-source.adapter';
import { PrismaIndexUpdateRepository } from './infrastructure/prisma-index-update.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const config = loadSearchEngineConfig({});

const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  clock,
  { record: async () => {} } as AuditRecordPort,
  new CourseContentRegistry(),
);
const catalog = new CatalogService(new PostgresFtsSearchAdapter(config), config);
const ledger = new PrismaIndexUpdateRepository();
const neutralRatings = { getRatingSignal: async () => ({ ratingAvg: null, ratingCount: 0 }) };
const indexing = new SearchIndexingService(ledger, clock, ids);
const apply = new IndexApplyService(
  ledger,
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

describe.skipIf(!hasTestDb)('047 search indexer round-trip (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const publish = async (me: Principal, title: string): Promise<string> => {
    const c = await courses.create(me, { title, description: `About ${title}` });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    return c.id;
  };

  it('publish → ledger → drain → searchable; unpublish → remove → gone', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publish(me, 'Linear Algebra');

    // 1) Before indexing catches up, search returns nothing (index empty) — but never errors (INV-8).
    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'algebra' })).total).toBe(0);

    // 2) The subscriber records ONE ledger update; the indexer drains it into the index.
    await indexing.recordChange({
      tenantId,
      courseId,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    const drained = await apply.drain();
    expect(drained).toBe(1);
    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'algebra' })).total).toBe(1);

    // 3) Unpublish → remove update → drain → no longer searchable (FR-013).
    await courses.unpublish(me, courseId);
    await indexing.recordChange({
      tenantId,
      courseId,
      kind: 'unpublished',
      sourceEventId: randomUUID(),
    });
    await apply.drain();
    expect((await catalog.searchCourses(me, { page: 1, limit: 50, q: 'algebra' })).total).toBe(0);
  });

  it('INV-8: search keeps serving already-indexed data while indexing lags (no failure)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const indexed = await publish(me, 'Already Indexed');
    await indexing.recordChange({
      tenantId,
      courseId: indexed,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    await apply.drain();

    // A second course is published but the indexer is "stopped" (we never drain its pending update).
    const pending = await publish(me, 'Pending Course');
    await indexing.recordChange({
      tenantId,
      courseId: pending,
      kind: 'published',
      sourceEventId: randomUUID(),
    });

    // Search still succeeds, returning the already-indexed course; the un-drained one is merely missing.
    const res = await catalog.searchCourses(me, { page: 1, limit: 50 });
    expect(res.items.map((c) => c.title)).toEqual(['Already Indexed']);
    // The pending update is still in the ledger (not yet processed) — indexing is independent of the read.
    const pendingRows = await db.searchIndexUpdate.findMany({ where: { status: 'pending' } });
    expect(pendingRows.length).toBe(1);
  });

  it('INDEXING-OFF-REQUEST-PATH: a search read writes nothing to the index or ledger', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publish(me, 'Read Only');
    await indexing.recordChange({
      tenantId,
      courseId,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    await apply.drain();

    const before = await db.searchDocument.count();
    const ledgerBefore = await db.searchIndexUpdate.count();
    // Run several searches + a suggest — none of them should mutate the index or the ledger.
    await catalog.searchCourses(me, { page: 1, limit: 50, q: 'read', facets: true });
    await catalog.suggest(me, 'rea');
    expect(await db.searchDocument.count()).toBe(before);
    expect(await db.searchIndexUpdate.count()).toBe(ledgerBefore);
  });
});
