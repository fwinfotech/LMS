// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { useSearch } from './use-search';

interface Captured {
  method: string;
  path: string;
}

/** Runtime whose transport records every search request and answers with a hit per term. */
function setup(workspaceId = 'ws-1', fail = false): { rt: Runtime; requests: Captured[] } {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      requests.push({ method: req.method, path });
      if (path.startsWith('/v1/search')) {
        if (fail) {
          return Promise.resolve({ status: 500, headers: {}, body: { error: { code: 'INTERNAL', message: 'boom' }, meta: {} } });
        }
        const term = new URLSearchParams(path.split('?')[1]).get('term') ?? '';
        return Promise.resolve({
          status: 200,
          headers: {},
          body: { data: { hits: [{ id: `hit-${term}`, type: 'Task', title: term, rank: 1 }], total: 1, limit: 20, offset: 0 }, meta: {} },
        });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId, role: 'member' });
  return { rt, requests };
}

const wrapper = (rt: Runtime) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(RuntimeProvider, { runtime: rt, children });
  };

describe('useSearch', () => {
  it('issues a search for a non-empty term and returns hits', async () => {
    const { rt, requests } = setup();
    const { result } = renderHook(() => useSearch('roadmap', { debounceMs: 0 }), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.data?.hits.length).toBe(1));
    expect(result.current.data!.hits[0]!.id).toBe('hit-roadmap');
    const searches = requests.filter((r) => r.path.startsWith('/v1/search'));
    expect(searches.length).toBe(1);
    expect(searches[0]!.path).toContain('term=roadmap');
  });

  it('short-circuits an empty / whitespace-only term — no request, empty result (FR-019)', async () => {
    const { rt, requests } = setup();
    const { result } = renderHook(() => useSearch('   ', { debounceMs: 0 }), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.data?.hits).toEqual([]));
    expect(requests.some((r) => r.path.startsWith('/v1/search'))).toBe(false);
  });

  it('clears results when the term is emptied (FR-019)', async () => {
    const { rt } = setup();
    const { result, rerender } = renderHook(({ term }) => useSearch(term, { debounceMs: 0 }), {
      wrapper: wrapper(rt),
      initialProps: { term: 'roadmap' },
    });
    await waitFor(() => expect(result.current.data?.hits.length).toBe(1));
    rerender({ term: '' });
    await waitFor(() => expect(result.current.data?.hits).toEqual([]));
  });

  it('keys the query by workspace so a workspace switch purges prior results (FR-019)', async () => {
    const { rt, requests } = setup('ws-1');
    const { result } = renderHook(() => useSearch('roadmap', { debounceMs: 0 }), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.data?.hits.length).toBe(1));
    const before = requests.filter((r) => r.path.startsWith('/v1/search')).length;

    // Switching workspace purges the query cache (WORKSPACE-PURGE) and re-keys the query.
    rt.sessionStore.getState().switchWorkspace('ws-2');
    await waitFor(() => {
      const after = requests.filter((r) => r.path.startsWith('/v1/search')).length;
      expect(after).toBeGreaterThan(before);
    });
  });

  it('surfaces an error state on a failed search (FR-020)', async () => {
    const { rt } = setup('ws-1', true);
    const { result } = renderHook(() => useSearch('roadmap', { debounceMs: 0 }), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
