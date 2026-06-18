import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { nodesTransport, tnode } from '../test-runtime';

/**
 * WORKSPACE-PURGE (frontend constitution Art. 3): switching workspace (or signing out) PURGES the
 * query cache, so tenant A's cached nodes can never render under tenant B. This mirrors the backend
 * tenant-isolation invariant at the client boundary — a stale cache is a cross-tenant leak.
 */
describe('INVARIANT WORKSPACE-PURGE', () => {
  const runtime = () => createRuntime({ baseUrl: 'http://test', transport: nodesTransport([tnode('a', { title: 'A' })]) });

  it('switching workspace clears cached data from the previous workspace', () => {
    const rt = runtime();
    rt.sessionStore.getState().signIn({ accountId: 'u', workspaceId: 'A', role: 'org_owner' });
    rt.queryClient.setQueryData(['nodes', 'A', 'tasks'], [tnode('secret', { title: 'tenant-A-only' })]);
    expect(rt.queryClient.getQueryData(['nodes', 'A', 'tasks'])).toBeDefined();

    rt.sessionStore.getState().switchWorkspace('B');

    expect(rt.sessionStore.getState().auth?.workspaceId).toBe('B');
    expect(rt.queryClient.getQueryData(['nodes', 'A', 'tasks'])).toBeUndefined(); // purged
  });

  it('signing out purges the cache too', () => {
    const rt = runtime();
    rt.sessionStore.getState().signIn({ accountId: 'u', workspaceId: 'A', role: 'org_owner' });
    rt.queryClient.setQueryData(['nodes', 'A', 'tasks'], [tnode('x', {})]);
    rt.sessionStore.getState().signOut();
    expect(rt.queryClient.getQueryData(['nodes', 'A', 'tasks'])).toBeUndefined();
    expect(rt.sessionStore.getState().auth).toBeNull();
  });

  it('switching to the SAME workspace does not churn the cache', () => {
    const rt = runtime();
    rt.sessionStore.getState().signIn({ accountId: 'u', workspaceId: 'A', role: 'org_owner' });
    rt.queryClient.setQueryData(['nodes', 'A', 'tasks'], [tnode('keep', {})]);
    rt.sessionStore.getState().switchWorkspace('A'); // no-op
    expect(rt.queryClient.getQueryData(['nodes', 'A', 'tasks'])).toBeDefined();
  });
});
