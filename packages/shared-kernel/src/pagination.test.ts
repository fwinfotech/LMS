import { describe, expect, it } from 'vitest';

import { buildPaginationMeta, MAX_LIMIT, normalizePageParams } from './pagination';

describe('pagination', () => {
  it('clamps page and limit to safe bounds', () => {
    expect(normalizePageParams({ page: 0, limit: 5 })).toEqual({ page: 1, limit: 5 });
    expect(normalizePageParams({ page: 3, limit: 9999 })).toEqual({ page: 3, limit: MAX_LIMIT });
    expect(normalizePageParams({})).toEqual({ page: 1, limit: 20 });
  });

  it('computes total pages', () => {
    expect(buildPaginationMeta(1, 20, 41)).toEqual({
      page: 1,
      limit: 20,
      total: 41,
      totalPages: 3,
    });
    expect(buildPaginationMeta(1, 20, 0).totalPages).toBe(1);
  });
});
