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
const indexing = new SearchIndexingService(ledger, clock, ids);
const apply = new IndexApplyService(
  ledger,
  new PostgresIndexerAdapter(),
  new PrismaCourseSourceAdapter(),
  { getRatingSignal: async () => ({ ratingAvg: null, ratingCount: 0 }) },
  config,
  clock,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});
const publish = async (me: Principal, title: string): Promise<string> => {
  const c = await courses.create(me, { title, description: `About ${title}` });
  await courses.setSections(me, c.id, [{ title: 'S' }]);
  await courses.publish(me, c.id);
  return c.id;
};

/**
 * 047 indexing safety invariants (Art. II) — `test:invariants:gate`.
 *
 *   INDEXING-OFF-REQUEST-PATH: a search read never blocks on indexing and never writes to the index or the
 *                              ledger (Art. VII, SC-008) — searches keep serving while indexing lags.
 *   EXACTLY-ONE-ENTRY:         a redelivered change (≥3×) collapses to one ledger row AND one index document
 *                              (idempotent dedupe key + upsert on course_id, SC-009).
 */
describe.skipIf(!hasTestDb)('047 indexing safety invariants', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('INDEXING-OFF-REQUEST-PATH: search reads do not write and keep serving while indexing lags', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const indexed = await publish(me, 'Served Course');
    await indexing.recordChange({
      tenantId,
      courseId: indexed,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    await apply.drain();

    // A pending update exists but is never drained — indexing "lags".
    const lagging = await publish(me, 'Lagging Course');
    await indexing.recordChange({
      tenantId,
      courseId: lagging,
      kind: 'published',
      sourceEventId: randomUUID(),
    });

    const docsBefore = await db.searchDocument.count();
    const ledgerBefore = await db.searchIndexUpdate.count();

    // Reads succeed (never error), return the already-indexed course, and mutate nothing.
    const res = await catalog.searchCourses(me, { page: 1, limit: 50, facets: true });
    await catalog.suggest(me, 'ser');
    expect(res.items.map((c) => c.title)).toEqual(['Served Course']); // lagging one absent, not an error

    expect(await db.searchDocument.count()).toBe(docsBefore); // no write from the read path
    expect(await db.searchIndexUpdate.count()).toBe(ledgerBefore);
    // The lagging update is still pending — proving the read did not drive indexing.
    expect(await db.searchIndexUpdate.count({ where: { status: 'pending' } })).toBe(1);
  });

  it('EXACTLY-ONE-ENTRY: a change re-processed ≥3× yields one ledger row and one index document (SC-009)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publish(me, 'Idempotent Course');
    const sourceEventId = randomUUID();

    // Same source event redelivered three times → still one ledger row (dedupe key).
    for (let i = 0; i < 3; i++) {
      await indexing.recordChange({ tenantId, courseId, kind: 'published', sourceEventId });
    }
    expect(await db.searchIndexUpdate.count({ where: { courseId } })).toBe(1);

    // Drain, then enqueue + drain two more distinct upserts → still exactly one index document.
    await apply.drain();
    await indexing.recordChange({
      tenantId,
      courseId,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    await apply.drain();
    await indexing.recordChange({
      tenantId,
      courseId,
      kind: 'published',
      sourceEventId: randomUUID(),
    });
    await apply.drain();
    expect(await db.searchDocument.count({ where: { courseId } })).toBe(1);
  });
});
