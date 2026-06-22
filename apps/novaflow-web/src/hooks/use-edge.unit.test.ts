// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { useCreateEdge, useEdgesByType } from './use-edge';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

function setup(): { rt: Runtime; requests: Captured[] } {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (req.method === 'GET' && path.startsWith('/v1/edges')) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: [{ id: 'e1', workspaceId: 'ws-1', from: 'a', to: 'b', type: 'depends_on', properties: {}, created: 't', deleted: null }], meta: {} } });
      }
      if (req.method === 'POST' && path === '/v1/edges') {
        return Promise.resolve({ status: 201, headers: {}, body: { data: { id: 'e1', workspaceId: 'ws-1', from: body.from, to: body.to, type: body.type, properties: {}, created: 't', deleted: null }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'member' });
  return { rt, requests };
}

const wrapper = (rt: Runtime) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(RuntimeProvider, { runtime: rt, children });
  };

describe('useEdgesByType', () => {
  it('calls the GET /v1/edges wrapper and returns the edges', async () => {
    const { rt, requests } = setup();
    const { result } = renderHook(() => useEdgesByType('depends_on'), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.data).toBeTruthy());
    expect(result.current.data!.map((e) => e.id)).toEqual(['e1']);
    const get = requests.find((r) => r.method === 'GET' && r.path.startsWith('/v1/edges'));
    expect(get?.path).toBe('/v1/edges?type=depends_on');
  });

  it('does not fetch for an empty type', () => {
    const { rt, requests } = setup();
    renderHook(() => useEdgesByType(''), { wrapper: wrapper(rt) });
    expect(requests.some((r) => r.method === 'GET')).toBe(false);
  });
});

describe('useCreateEdge', () => {
  it('routes through SyncEngine.createEdge and invalidates edge + impact queries on success', async () => {
    const { rt, requests } = setup();
    const invalidated: unknown[] = [];
    const orig = rt.queryClient.invalidateQueries.bind(rt.queryClient);
    rt.queryClient.invalidateQueries = ((filters?: { queryKey?: readonly unknown[] }, options?: unknown) => {
      if (filters?.queryKey) invalidated.push(filters.queryKey[0]);
      return orig(filters as never, options as never);
    }) as typeof rt.queryClient.invalidateQueries;

    const { result } = renderHook(() => useCreateEdge(), { wrapper: wrapper(rt) });
    await result.current.mutateAsync({ from: 'n1', to: 'n2', type: 'depends_on' });

    const post = requests.find((r) => r.method === 'POST' && r.path === '/v1/edges');
    expect(post?.body).toMatchObject({ from: 'n1', to: 'n2', type: 'depends_on' });
    // On success the hook invalidates the edge + impact caches so the UI refreshes (FR-010).
    await waitFor(() => expect(invalidated).toEqual(expect.arrayContaining(['edges', 'impact'])));
  });
});
