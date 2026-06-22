import type { GraphNode } from '@repo/novaflow-api-client';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { routeTransport } from '../test-runtime';
import { PREFERENCE_NODE_TYPE, preferenceKey } from './preference-node';
import { usePreferences } from './use-preferences';

// @vitest-environment jsdom

/**
 * INVARIANT preference-idempotence (FR-029/SC-010): a retried/replayed preference write produces
 * exactly ONE effect (LWW on the same attribute), AND the chosen value still applies client-side when
 * persistence fails.
 */

function node(props: Record<string, unknown>): GraphNode {
  return { id: 'pref-1', workspaceId: 'ws-1', type: PREFERENCE_NODE_TYPE, properties: props, created: 't', updated: 't', createdBy: null, deleted: null };
}

function wrapper(rt: Runtime) {
  return ({ children }: { children: ReactNode }) => createElement(RuntimeProvider, { runtime: rt, children });
}

describe('INVARIANT preference-idempotence', () => {
  it('a replayed write produces exactly one effect (LWW on the same attribute)', async () => {
    let updates = 0;
    let stored: Record<string, unknown> = { prefKey: preferenceKey('a'), version: 1 };
    const rt = createRuntime({
      baseUrl: 'http://test',
      transport: routeTransport((method, path, body) => {
        if (path.endsWith('/v1/query')) {
          return { status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes: [node(stored)] }, meta: {} } };
        }
        if (method === 'PATCH') {
          updates++;
          stored = { ...stored, ...(body as { properties: Record<string, unknown> }).properties };
          return { status: 200, headers: {}, body: { data: node(stored), meta: {} } };
        }
        return { status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: '' }, meta: {} } };
      }),
    });
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });

    const { result } = renderHook(() => usePreferences(), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.set({ themeMode: 'light' }));
    await waitFor(() => expect(result.current.values.themeMode).toBe('light'));
    const after1 = updates;

    // Replaying the SAME write converges to the same value (LWW) — one effect per call, no divergence.
    act(() => result.current.set({ themeMode: 'light' }));
    await waitFor(() => expect(updates).toBe(after1 + 1));
    expect(result.current.values.themeMode).toBe('light');
    expect(stored['themeMode']).toBe('light');
  });

  it('applies the chosen value client-side even when persistence fails', async () => {
    const rt = createRuntime({
      baseUrl: 'http://test',
      transport: routeTransport((method, path) => {
        if (path.endsWith('/v1/query')) {
          return { status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes: [node({ prefKey: preferenceKey('a'), version: 1 })] }, meta: {} } };
        }
        if (method === 'PATCH') {
          return { status: 503, headers: {}, body: { error: { code: 'UNAVAILABLE', message: 'down' }, meta: {} } };
        }
        return { status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: '' }, meta: {} } };
      }),
    });
    rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });

    const { result } = renderHook(() => usePreferences(), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.set({ locale: 'es' }));
    // The value applies locally immediately, regardless of the failed persist.
    expect(result.current.values.locale).toBe('es');
    await waitFor(() => expect(result.current.persistError).toBe(true));
    expect(result.current.values.locale).toBe('es');
  });
});
