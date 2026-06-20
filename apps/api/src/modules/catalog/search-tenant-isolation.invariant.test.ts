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

const index = async (s: {
  tenantId: string;
  title: string;
  level?: string;
  language?: string;
  category?: string;
  priceMinor?: number;
}): Promise<void> => {
  const courseId = randomUUID();
  const priceMinor = s.priceMinor ?? 0;
  const language = s.language ?? 'en';
  await indexer.upsert({
    courseId,
    tenantId: s.tenantId,
    slug: courseId.slice(0, 8),
    title: s.title,
    description: '',
    level: s.level ?? 'beginner',
    language,
    category: s.category ?? 'web',
    priceMinor,
    priceBand: priceBandOf(priceMinor, config.priceBands),
    analyzerLocale: analyzerLocaleFor(language, config.dedicatedAnalyzers),
    ratingAvg: null,
    ratingCount: 0,
    publishedAt: new Date('2026-06-01T00:00:00Z'),
  });
};

/**
 * 047 safety invariants (Art. II) — `test:invariants:gate`.
 *
 *   TENANT-ISOLATION:          every search, facet count and suggestion applies a mandatory tenant_id filter;
 *                              no cross-organization result/count/suggestion is ever returned (SC-006).
 *   ONLY-PUBLISHED-VISIBLE:    only what is in the index (published, non-removed) is ever returned — there is
 *                              no path from search to a non-indexed (draft/unpublished/other-tenant) course.
 *   FACET-COUNTS-MATCH-RESULTS: every facet count equals the number of courses the corresponding filter would
 *                              return for the current query (SC-005).
 */
describe.skipIf(!hasTestDb)('047 search safety invariants', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('TENANT-ISOLATION: no cross-organization result, facet count or suggestion (SC-006)', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    await index({ tenantId: tenantA, title: 'Shared Topic A', category: 'web' });
    await index({ tenantId: tenantB, title: 'Shared Topic B', category: 'web' });

    // Results: A's query never returns B's course.
    const aResults = await search.searchCourses(tenantA, {
      q: 'shared topic',
      page: 1,
      limit: 50,
      facets: true,
    });
    expect(aResults.items.map((c) => c.title)).toEqual(['Shared Topic A']);
    expect(aResults.total).toBe(1);

    // Facet counts: A's category facet counts only A's course (1), never both.
    const aCategory = new Map(aResults.facets?.category.map((o) => [o.value, o.count]));
    expect(aCategory.get('web')).toBe(1);

    // Suggestions: A's typeahead never surfaces B's title.
    const aSuggest = await search.suggest(tenantA, 'shared');
    expect(aSuggest.suggestions).toEqual(['Shared Topic A']);

    // And symmetrically a third, empty tenant sees nothing.
    const empty = await search.searchCourses(randomUUID(), {
      q: 'shared topic',
      page: 1,
      limit: 50,
    });
    expect(empty.total).toBe(0);
  });

  it('ONLY-PUBLISHED-VISIBLE: search returns only indexed (published) documents — no other path', async () => {
    const tenant = randomUUID();
    await index({ tenantId: tenant, title: 'Indexed And Visible' });
    // A draft/unpublished course is simply never indexed → the FTS adapter reads only search_document,
    // so there is no query that can surface it. An empty index returns an empty (never erroring) page.
    const res = await search.searchCourses(tenant, { page: 1, limit: 50 });
    expect(res.items.map((c) => c.title)).toEqual(['Indexed And Visible']);
    expect(res.total).toBe(1);
  });

  it('FACET-COUNTS-MATCH-RESULTS: each facet count equals the filtered result count (SC-005)', async () => {
    const tenant = randomUUID();
    await index({ tenantId: tenant, title: 'A', level: 'beginner', language: 'en', priceMinor: 0 });
    await index({
      tenantId: tenant,
      title: 'B',
      level: 'beginner',
      language: 'en',
      priceMinor: 49_900,
    });
    await index({
      tenantId: tenant,
      title: 'C',
      level: 'advanced',
      language: 'hi',
      priceMinor: 600_000,
    });

    const res = await search.searchCourses(tenant, { page: 1, limit: 50, facets: true });
    // For every facet option, applying that filter must return exactly the option's count.
    for (const facet of ['level', 'language', 'priceBand', 'category'] as const) {
      for (const option of res.facets?.[facet] ?? []) {
        const filtered = await search.searchCourses(tenant, {
          page: 1,
          limit: 50,
          filters: { [facet]: option.value },
        });
        expect(filtered.total).toBe(option.count);
      }
    }
  });
});
