import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { loadSearchEngineConfig } from './catalog.config';
import { analyzerLocaleFor } from './domain/analyzer';
import { priceBandOf } from './domain/price-band';
import { PostgresFtsSearchAdapter } from './infrastructure/postgres-fts-search.adapter';
import { PostgresIndexerAdapter } from './infrastructure/postgres-indexer.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const config = loadSearchEngineConfig({});
const search = new PostgresFtsSearchAdapter(config);
const indexer = new PostgresIndexerAdapter();

interface Seed {
  courseId?: string;
  tenantId: string;
  title: string;
  description?: string;
  level?: string;
  language?: string;
  category?: string;
  priceMinor?: number;
  ratingAvg?: number | null;
  ratingCount?: number;
  publishedAt?: Date;
}
const index = async (s: Seed): Promise<string> => {
  const courseId = s.courseId ?? randomUUID();
  const priceMinor = s.priceMinor ?? 0;
  const language = s.language ?? 'en';
  await indexer.upsert({
    courseId,
    tenantId: s.tenantId,
    slug: courseId.slice(0, 8),
    title: s.title,
    description: s.description ?? '',
    level: s.level ?? 'beginner',
    language,
    category: s.category ?? 'web',
    priceMinor,
    priceBand: priceBandOf(priceMinor, config.priceBands),
    analyzerLocale: analyzerLocaleFor(language, config.dedicatedAnalyzers),
    ratingAvg: s.ratingAvg ?? null,
    ratingCount: s.ratingCount ?? 0,
    publishedAt: s.publishedAt ?? new Date('2026-06-01T00:00:00Z'),
  });
  return courseId;
};

describe.skipIf(!hasTestDb)('047 PostgresFtsSearchAdapter (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('ranks a stronger textual match above a weaker one (FR-001)', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'React Basics', description: 'intro' });
    await index({
      tenantId: t,
      title: 'Advanced Topics',
      description: 'a passing mention of react somewhere',
    });
    const res = await search.searchCourses(t, { q: 'react', page: 1, limit: 10 });
    expect(res.items[0]?.title).toBe('React Basics'); // exact-ish title match ranks first
  });

  it('a single-character typo still finds the intended course (FR-002, SC-002)', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'Introduction to Photosynthesis' });
    const res = await search.searchCourses(t, { q: 'photosynthsis', page: 1, limit: 10 });
    expect(res.items.map((c) => c.title)).toContain('Introduction to Photosynthesis');
  });

  it('INV-4: a low-rated exact match outranks a high-rated weak match', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'Machine Learning', ratingAvg: 1.0, ratingCount: 50 });
    await index({
      tenantId: t,
      title: 'Cooking Class',
      description: 'a single passing reference to machine learning',
      ratingAvg: 5.0,
      ratingCount: 500,
    });
    const res = await search.searchCourses(t, { q: 'machine learning', page: 1, limit: 10 });
    expect(res.items[0]?.title).toBe('Machine Learning'); // textual relevance dominates rating
  });

  it('among comparable textual matches the better-rated ranks first (SC-003)', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'Yoga Course', ratingAvg: 4.9, ratingCount: 20 });
    await index({ tenantId: t, title: 'Yoga Course Two', ratingAvg: 2.0, ratingCount: 20 });
    const res = await search.searchCourses(t, { q: 'yoga course', page: 1, limit: 10 });
    // both match comparably; the higher-rated one should be at or above the lower-rated one.
    const titles = res.items.map((c) => c.title);
    expect(titles.indexOf('Yoga Course')).toBeLessThan(titles.indexOf('Yoga Course Two'));
  });

  it('facet counts equal the filtered result counts incl. zero (FR-004, SC-005)', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'A', level: 'beginner', language: 'en', category: 'web' });
    await index({ tenantId: t, title: 'B', level: 'beginner', language: 'hi', category: 'data' });
    await index({ tenantId: t, title: 'C', level: 'advanced', language: 'en', category: 'web' });

    const res = await search.searchCourses(t, { page: 1, limit: 50, facets: true });
    const levelMap = new Map(res.facets?.level.map((o) => [o.value, o.count]));
    expect(levelMap.get('beginner')).toBe(2);
    expect(levelMap.get('advanced')).toBe(1);
    const langMap = new Map(res.facets?.language.map((o) => [o.value, o.count]));
    expect(langMap.get('en')).toBe(2);
    expect(langMap.get('hi')).toBe(1);

    // Applying a filter narrows results AND the facet counts reflect the narrowed set.
    const filtered = await search.searchCourses(t, {
      page: 1,
      limit: 50,
      facets: true,
      filters: { level: 'beginner' },
    });
    expect(filtered.total).toBe(2);
    const fLevel = new Map(filtered.facets?.level.map((o) => [o.value, o.count]));
    expect(fLevel.get('beginner')).toBe(2);
    expect(fLevel.get('advanced')).toBeUndefined(); // not present in the narrowed set
  });

  it('typeahead returns tenant-scoped prefix + fuzzy suggestions (FR-005)', async () => {
    const t = randomUUID();
    await index({ tenantId: t, title: 'React Basics' });
    await index({ tenantId: t, title: 'React Native Crash Course' });
    await index({ tenantId: randomUUID(), title: 'React In Another Org' }); // other tenant — never suggested

    const { suggestions } = await search.suggest(t, 'rea');
    expect(suggestions).toContain('React Basics');
    expect(suggestions).toContain('React Native Crash Course');
    expect(suggestions).not.toContain('React In Another Org');
  });

  it('stable paging — pages neither skip nor duplicate (FR-015, INV-6)', async () => {
    const t = randomUUID();
    for (let i = 0; i < 5; i++) {
      await index({
        tenantId: t,
        title: `Course ${i}`,
        publishedAt: new Date('2026-06-01T00:00:00Z'),
      });
    }
    const page1 = await search.searchCourses(t, { page: 1, limit: 2 });
    const page2 = await search.searchCourses(t, { page: 2, limit: 2 });
    const page3 = await search.searchCourses(t, { page: 3, limit: 2 });
    const ids = [...page1.items, ...page2.items, ...page3.items].map((c) => c.id);
    expect(new Set(ids).size).toBe(5); // no duplicates across pages
    expect(page1.total).toBe(5);
  });
});
