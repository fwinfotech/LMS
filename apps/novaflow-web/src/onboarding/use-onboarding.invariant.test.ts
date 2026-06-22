// @vitest-environment jsdom
import type { GraphNode } from '@repo/novaflow-api-client';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { createRuntime, type Runtime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { PREFERENCE_NODE_TYPE, preferenceKey } from '../preferences/preference-node';
import { routeTransport } from '../test-runtime';
import { useOnboarding } from './use-onboarding';

/**
 * INVARIANT onboarding-shown-once (FR-026/SC-008): once `onboardingCompleted` is set, the flow NEVER
 * auto-reappears on re-entry — while remaining re-openable on demand (the host's `open` prop).
 */
function prefNode(props: Record<string, unknown>): GraphNode {
  return { id: 'pref-1', workspaceId: 'ws-1', type: PREFERENCE_NODE_TYPE, properties: props, created: 't', updated: 't', createdBy: null, deleted: null };
}

function makeRuntime(initial: Record<string, unknown> = {}) {
  let stored: Record<string, unknown> = { prefKey: preferenceKey('a'), version: 1, ...initial };
  const rt = createRuntime({
    baseUrl: 'http://test',
    transport: routeTransport((method, path, body) => {
      if (path.endsWith('/v1/query')) return { status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes: [prefNode(stored)] }, meta: {} } };
      if (method === 'PATCH') {
        stored = { ...stored, ...(body as { properties: Record<string, unknown> }).properties };
        return { status: 200, headers: {}, body: { data: prefNode(stored), meta: {} } };
      }
      return { status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: '' }, meta: {} } };
    }),
  });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return rt;
}

const wrapper = (rt: Runtime) => ({ children }: { children: ReactNode }) =>
  createElement(RuntimeProvider, { runtime: rt, children });

describe('INVARIANT onboarding-shown-once', () => {
  it('auto-shows for a fresh account, then never auto-shows once completed', async () => {
    const rt = makeRuntime();
    const { result } = renderHook(() => useOnboarding(), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.shouldAutoShow).toBe(true);

    act(() => result.current.complete());
    await waitFor(() => expect(result.current.shouldAutoShow).toBe(false));
  });

  it('does not auto-show for an account that already completed onboarding', async () => {
    const rt = makeRuntime({ onboardingCompleted: true });
    const { result } = renderHook(() => useOnboarding(), { wrapper: wrapper(rt) });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.shouldAutoShow).toBe(false);
  });
});
