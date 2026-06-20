import { describe, expect, it, vi } from 'vitest';

import { loadSearchEngineConfig } from '../catalog.config';
import type {
  CourseSourcePort,
  CourseSourceRow,
  IndexerPort,
  IndexUpdate,
  IndexUpdateRepository,
  RatingSignalPort,
  SearchableCourse,
} from '../domain/ports';
import { IndexApplyService } from './index-apply.service';

const config = loadSearchEngineConfig({});
const clock = { now: () => new Date('2026-06-20T00:00:00Z') };

const courseRow = (over: Partial<CourseSourceRow> = {}): CourseSourceRow => ({
  courseId: 'c1',
  tenantId: 't1',
  slug: 'react-basics',
  title: 'React Basics',
  description: 'Learn React',
  metadata: { level: 'beginner', language: 'en', category: 'web', priceMinor: 49900 },
  publishedAt: new Date('2026-06-01T00:00:00Z'),
  ...over,
});

const makeCourses = (row: CourseSourceRow | null): CourseSourcePort => ({
  getPublished: vi.fn(async () => row),
  listPublished: vi.fn(async () => (row ? [row] : [])),
});
const makeRatings = (sig: { ratingAvg: number | null; ratingCount: number }): RatingSignalPort => ({
  getRatingSignal: vi.fn(async () => sig),
});

describe('047 IndexApplyService — drain + document build', () => {
  it('builds a PII-free document with priceBand + analyzerLocale + rating snapshot, marks processed', async () => {
    const upserts: SearchableCourse[] = [];
    const indexer: IndexerPort = {
      upsert: async (d) => {
        upserts.push(d);
      },
      remove: async () => undefined,
    };
    const processed: string[] = [];
    const ledger: IndexUpdateRepository = {
      enqueue: async () => undefined,
      claimBatch: async (): Promise<IndexUpdate[]> => [
        { id: 'u1', tenantId: 't1', courseId: 'c1', op: 'upsert', attempts: 0 },
      ],
      markProcessed: async (id) => {
        processed.push(id);
      },
      markFailed: async () => undefined,
    };
    const svc = new IndexApplyService(
      ledger,
      indexer,
      makeCourses(courseRow()),
      makeRatings({ ratingAvg: 4.6, ratingCount: 128 }),
      config,
      clock,
    );
    const n = await svc.drain();
    expect(n).toBe(1);
    expect(processed).toEqual(['u1']);
    const doc = upserts[0];
    if (doc === undefined) throw new Error('expected an upserted document');
    expect(doc).toMatchObject({
      courseId: 'c1',
      tenantId: 't1',
      level: 'beginner',
      language: 'en',
      category: 'web',
      priceMinor: 49900,
      priceBand: 'Under ₹500',
      analyzerLocale: 'en',
      ratingAvg: 4.6,
      ratingCount: 128,
    });
    // No learner PII fields exist on the document type — only course metadata.
    expect(Object.keys(doc).sort()).toEqual(
      [
        'analyzerLocale',
        'category',
        'courseId',
        'description',
        'language',
        'level',
        'priceBand',
        'priceMinor',
        'publishedAt',
        'ratingAvg',
        'ratingCount',
        'slug',
        'tenantId',
        'title',
      ].sort(),
    );
  });

  it('unrated course → neutral document (ratingAvg null, no penalty FR-008)', async () => {
    const upserts: SearchableCourse[] = [];
    const indexer: IndexerPort = {
      upsert: async (d) => {
        upserts.push(d);
      },
      remove: async () => undefined,
    };
    const ledger: IndexUpdateRepository = {
      enqueue: async () => undefined,
      claimBatch: async () => [
        { id: 'u1', tenantId: 't1', courseId: 'c1', op: 'upsert', attempts: 0 },
      ],
      markProcessed: async () => undefined,
      markFailed: async () => undefined,
    };
    const svc = new IndexApplyService(
      ledger,
      indexer,
      makeCourses(courseRow()),
      makeRatings({ ratingAvg: null, ratingCount: 0 }),
      config,
      clock,
    );
    await svc.drain();
    expect(upserts[0]?.ratingAvg).toBeNull();
    expect(upserts[0]?.ratingCount).toBe(0);
  });

  it('remove op removes the document and never indexes; vanished course is removed not upserted', async () => {
    const removed: string[] = [];
    const indexer: IndexerPort = {
      upsert: vi.fn(async () => undefined),
      remove: async (id) => {
        removed.push(id);
      },
    };
    const claim: IndexUpdate[] = [
      { id: 'u1', tenantId: 't1', courseId: 'gone', op: 'remove', attempts: 0 },
      { id: 'u2', tenantId: 't1', courseId: 'vanished', op: 'upsert', attempts: 0 },
    ];
    let calls = 0;
    const ledger: IndexUpdateRepository = {
      enqueue: async () => undefined,
      claimBatch: async () => (calls++ === 0 ? claim : []),
      markProcessed: async () => undefined,
      markFailed: async () => undefined,
    };
    const svc = new IndexApplyService(
      ledger,
      indexer,
      makeCourses(null), // getPublished returns null → no longer visible
      makeRatings({ ratingAvg: null, ratingCount: 0 }),
      config,
      clock,
    );
    await svc.drain();
    expect(removed).toEqual(['gone', 'vanished']); // both removed; upsert never called
    expect(indexer.upsert).not.toHaveBeenCalled();
  });

  it('on failure marks retry/dead with incremented attempts', async () => {
    const failures: Array<{ id: string; attempts: number }> = [];
    const indexer: IndexerPort = {
      upsert: async () => {
        throw new Error('engine down');
      },
      remove: async () => undefined,
    };
    const ledger: IndexUpdateRepository = {
      enqueue: async () => undefined,
      claimBatch: async () => [
        { id: 'u1', tenantId: 't1', courseId: 'c1', op: 'upsert', attempts: 2 },
      ],
      markProcessed: async () => undefined,
      markFailed: async (id, attempts) => {
        failures.push({ id, attempts });
      },
    };
    const svc = new IndexApplyService(
      ledger,
      indexer,
      makeCourses(courseRow()),
      makeRatings({ ratingAvg: 5, ratingCount: 3 }),
      config,
      clock,
    );
    await svc.drain();
    expect(failures).toEqual([{ id: 'u1', attempts: 3 }]); // attempts incremented; repo decides retry vs dead
  });

  it('reindexAll seeds documents from every published course', async () => {
    const upserts: SearchableCourse[] = [];
    const indexer: IndexerPort = {
      upsert: async (d) => {
        upserts.push(d);
      },
      remove: async () => undefined,
    };
    const ledger: IndexUpdateRepository = {
      enqueue: async () => undefined,
      claimBatch: async () => [],
      markProcessed: async () => undefined,
      markFailed: async () => undefined,
    };
    const svc = new IndexApplyService(
      ledger,
      indexer,
      makeCourses(courseRow()),
      makeRatings({ ratingAvg: 4, ratingCount: 9 }),
      config,
      clock,
    );
    const n = await svc.reindexAll();
    expect(n).toBe(1);
    expect(upserts[0]?.courseId).toBe('c1');
  });
});
