import { describe, expect, it } from 'vitest';

import { filterCatalog, mapCatalogPage, normalizeQuery } from './mappers';
import type { CatalogCourse } from './types';

describe('mapCatalogPage', () => {
  it('maps items and paging from the envelope', () => {
    const body = {
      data: {
        items: [
          {
            id: 'c1',
            slug: 's',
            title: 'T',
            description: 'd',
            level: 'beginner',
            ratingAvg: 4.5,
            ratingCount: 10,
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
      },
    };
    const page = mapCatalogPage(body);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: 'c1',
      title: 'T',
      level: 'beginner',
      ratingCount: 10,
    });
    expect(page.total).toBe(1);
  });

  it('drops items without an id and defaults a missing level/rating', () => {
    const page = mapCatalogPage({
      data: { items: [{ title: 'no id' }, { id: 'c2', title: 'ok' }] },
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.level).toBeNull();
    expect(page.items[0]?.ratingCount).toBe(0);
  });
});

describe('normalizeQuery', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeQuery('  hello   world  ')).toBe('hello world');
    expect(normalizeQuery('   ')).toBe('');
  });
});

describe('filterCatalog', () => {
  const course = (id: string, title: string, description = ''): CatalogCourse => ({
    id,
    slug: id,
    title,
    description,
    level: null,
    ratingAvg: null,
    ratingCount: 0,
  });
  const items = [
    course('c1', 'Intro to React'),
    course('c2', 'Advanced TypeScript', 'generics and types'),
    course('c3', 'Design Systems'),
  ];

  it('returns all items for an empty query', () => {
    expect(filterCatalog(items, '   ')).toHaveLength(3);
  });

  it('matches title or description case-insensitively', () => {
    expect(filterCatalog(items, 'react').map((c) => c.id)).toEqual(['c1']);
    expect(filterCatalog(items, 'GENERICS').map((c) => c.id)).toEqual(['c2']);
    expect(filterCatalog(items, 'zzz')).toHaveLength(0);
  });
});
