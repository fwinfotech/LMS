import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { SearchableCourse } from './domain/ports';
import { PostgresIndexerAdapter } from './infrastructure/postgres-indexer.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const indexer = new PostgresIndexerAdapter();

const doc = (over: Partial<SearchableCourse> = {}): SearchableCourse => ({
  courseId: randomUUID(),
  tenantId: randomUUID(),
  slug: 'slug',
  title: 'React Basics',
  description: 'Learn React',
  level: 'beginner',
  language: 'en',
  category: 'web',
  priceMinor: 0,
  priceBand: 'Free',
  analyzerLocale: 'en',
  ratingAvg: null,
  ratingCount: 0,
  publishedAt: new Date('2026-06-01T00:00:00Z'),
  ...over,
});

describe.skipIf(!hasTestDb)(
  '047 PostgresIndexerAdapter (integration) — idempotent on course_id',
  () => {
    const db = createTestClient();
    beforeEach(async () => {
      await resetDatabase(db);
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it('INV-3: re-applying the same document ≥3× yields exactly one row (SC-009)', async () => {
      const d = doc();
      await indexer.upsert(d);
      await indexer.upsert({ ...d, title: 'React Basics v2' });
      await indexer.upsert({ ...d, title: 'React Basics v3' });
      const rows = await db.searchDocument.findMany({ where: { courseId: d.courseId } });
      expect(rows.length).toBe(1);
      expect(rows[0]?.title).toBe('React Basics v3'); // last write wins, still one row
    });

    it('the search_vector is recomputed by the trigger on upsert', async () => {
      const d = doc({ title: 'Quantum Mechanics', description: 'physics' });
      await indexer.upsert(d);
      const rows = await db.$queryRawUnsafe<Array<{ has_vector: boolean }>>(
        `SELECT search_vector @@ websearch_to_tsquery('english','quantum') AS has_vector
       FROM search_document WHERE course_id = $1::uuid`,
        d.courseId,
      );
      expect(rows[0]?.has_vector).toBe(true);
    });

    it('remove deletes the document (idempotent; removing twice is a no-op)', async () => {
      const d = doc();
      await indexer.upsert(d);
      await indexer.remove(d.courseId);
      await indexer.remove(d.courseId); // second remove is safe
      const rows = await db.searchDocument.findMany({ where: { courseId: d.courseId } });
      expect(rows.length).toBe(0);
    });
  },
);
