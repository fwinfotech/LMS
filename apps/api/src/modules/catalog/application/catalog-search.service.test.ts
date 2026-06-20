import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { loadSearchEngineConfig } from '../catalog.config';
import type { CatalogPage, SearchOpts, SearchPort } from '../domain/ports';
import { CatalogService } from './catalog.service';

const config = loadSearchEngineConfig({});
const actor: Principal = { accountId: 'acc', tenantId: 'ten-1', role: 'learner' };

const fakePort = (overrides: Partial<SearchPort> = {}): SearchPort => ({
  searchCourses: vi.fn(async () => ({ items: [], total: 0 }) satisfies CatalogPage),
  suggest: vi.fn(async () => ({ suggestions: [] })),
  ...overrides,
});

describe('047 CatalogService.searchCourses — facets + filters (use case)', () => {
  it('passes tenant, filters, facets and locale (from the language filter) to the port', async () => {
    const capture: { tenantId?: string; opts?: SearchOpts } = {};
    const port = fakePort({
      searchCourses: vi.fn(async (tenantId: string, opts: SearchOpts) => {
        capture.tenantId = tenantId;
        capture.opts = opts;
        return { items: [], total: 0 };
      }),
    });
    const svc = new CatalogService(port, config);
    await svc.searchCourses(actor, {
      q: 'react',
      page: 2,
      limit: 10,
      filters: { level: 'beginner', language: 'hi', priceBand: 'Free', category: 'web' },
      facets: true,
    });
    expect(capture.tenantId).toBe('ten-1');
    expect(capture.opts).toMatchObject({
      q: 'react',
      page: 2,
      limit: 10,
      facets: true,
      filters: { level: 'beginner', language: 'hi', priceBand: 'Free', category: 'web' },
      locale: 'hi', // derived from the language filter
    });
  });

  it('maps facet distributions and zero counts through to the view (FR-004)', async () => {
    const port = fakePort({
      searchCourses: vi.fn(async () => ({
        items: [
          {
            id: 'c1',
            slug: 's',
            title: 'T',
            description: 'D',
            publishedAt: new Date('2026-06-01T00:00:00Z'),
            level: 'beginner',
            language: 'en',
            category: 'web',
            priceBand: 'Free',
            ratingAvg: 4.5,
            ratingCount: 10,
          },
        ],
        total: 1,
        facets: {
          level: [
            { value: 'beginner', count: 1 },
            { value: 'advanced', count: 0 },
          ],
          language: [{ value: 'en', count: 1 }],
          priceBand: [{ value: 'Free', count: 1 }],
          category: [{ value: 'web', count: 1 }],
        },
      })),
    });
    const svc = new CatalogService(port, config);
    const view = await svc.searchCourses(actor, { page: 1, limit: 20, facets: true });
    expect(view.facets?.level).toEqual([
      { value: 'beginner', count: 1 },
      { value: 'advanced', count: 0 }, // zero preserved, not dropped
    ]);
    expect(view.items[0]).toMatchObject({
      id: 'c1',
      publishedAt: '2026-06-01T00:00:00.000Z',
      priceBand: 'Free',
      ratingAvg: 4.5,
    });
  });

  it('omits facets from the view when not requested (014 shape preserved)', async () => {
    const svc = new CatalogService(fakePort(), config);
    const view = await svc.searchCourses(actor, { page: 1, limit: 20 });
    expect(view.facets).toBeUndefined();
    expect(view).toMatchObject({ items: [], total: 0, page: 1, limit: 20 });
  });
});

describe('047 CatalogService.suggest — typeahead (use case)', () => {
  it('rejects queries below the minimum-character floor (422)', async () => {
    const svc = new CatalogService(fakePort(), config); // default min = 2
    await expect(svc.suggest(actor, 'r')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('delegates to the port with the tenant and trimmed query', async () => {
    const capture: { tenantId?: string; q?: string } = {};
    const port = fakePort({
      suggest: vi.fn(async (tenantId: string, q: string) => {
        capture.tenantId = tenantId;
        capture.q = q;
        return { suggestions: ['React Basics'] };
      }),
    });
    const svc = new CatalogService(port, config);
    const out = await svc.suggest(actor, '  rea ');
    expect(capture.tenantId).toBe('ten-1');
    expect(capture.q).toBe('rea');
    expect(out.suggestions).toEqual(['React Basics']);
  });
});
