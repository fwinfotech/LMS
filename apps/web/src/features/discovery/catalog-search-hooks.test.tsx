// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ path: string; init: RequestInit | undefined }> = [];

const apiFetch = vi.fn(async (path: string, init?: RequestInit) => {
  calls.push({ path, init });
  return {
    json: async () => ({
      data: { items: [], total: 0, page: 1, limit: 12, suggestions: [] },
    }),
  } as unknown as Response;
});

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ apiFetch, session: { accountId: 'a' } }),
}));

import { type CatalogSearchParams, useCatalogSearch, useSuggest } from '../../lib/api-hooks';

const wrapper = (qc: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(cleanup);
beforeEach(() => {
  calls.length = 0;
  apiFetch.mockClear();
});

const params = (over: Partial<CatalogSearchParams> = {}): CatalogSearchParams => ({
  q: '',
  page: 1,
  limit: 12,
  ...over,
});

describe('useCatalogSearch (047 /catalog/courses)', () => {
  it('requests facet counts and encodes the active query + filters', async () => {
    const qc = new QueryClient();
    renderHook(
      () => useCatalogSearch(params({ q: 'data', level: 'Beginner', priceBand: 'Free' })),
      {
        wrapper: wrapper(qc),
      },
    );
    await waitFor(() => expect(calls.length).toBe(1));
    const path = calls[0]?.path ?? '';
    expect(path).toContain('/v1/catalog/courses?');
    expect(path).toContain('q=data');
    expect(path).toContain('level=Beginner');
    expect(path).toContain('priceBand=Free');
    expect(path).toContain('facets=true');
    expect(path).toContain('page=1');
    expect(path).toContain('limit=12');
  });

  it('omits unselected facets from the query string', async () => {
    const qc = new QueryClient();
    renderHook(() => useCatalogSearch(params({ q: 'x' })), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    const path = calls[0]?.path ?? '';
    expect(path).not.toContain('level=');
    expect(path).not.toContain('category=');
  });

  it('refetches with a new path when a facet is added (cache key changes)', async () => {
    const qc = new QueryClient();
    const { rerender } = renderHook((p: CatalogSearchParams) => useCatalogSearch(p), {
      wrapper: wrapper(qc),
      initialProps: params({ q: 'data' }),
    });
    await waitFor(() => expect(calls.length).toBe(1));
    await act(async () => {
      rerender(params({ q: 'data', category: 'Cloud' }));
    });
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]?.path).toContain('category=Cloud');
  });
});

describe('useSuggest (047 /catalog/suggest)', () => {
  it('is disabled below the 2-char minimum (no request)', async () => {
    const qc = new QueryClient();
    renderHook(() => useSuggest('a'), { wrapper: wrapper(qc) });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(0);
  });

  it('fetches suggestions once the query reaches the minimum', async () => {
    const qc = new QueryClient();
    renderHook(() => useSuggest('react'), { wrapper: wrapper(qc) });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]?.path).toBe('/v1/catalog/suggest?q=react');
  });
});
