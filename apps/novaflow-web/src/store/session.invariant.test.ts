import type { Transport } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { nodesTransport, tnode } from '../test-runtime';
import { performSwitchWorkspace } from './session';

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

  // 041 FR-032: performSwitchWorkspace purges the prior workspace cache AND re-resolves the role
  // from the server (/v1/auth/me) for the new workspace — the role is never a client-picked value.
  it('performSwitchWorkspace purges prior-workspace cache and re-resolves role from the server', async () => {
    const transport: Transport = {
      send(req) {
        const path = req.url.replace(/^https?:\/\/[^/]+/, '');
        if (req.method === 'GET' && path === '/v1/auth/me') {
          // The server says the role in workspace B is member (not the org_owner from A).
          return Promise.resolve({ status: 200, headers: {}, body: { data: { accountId: 'u', workspaceId: 'B', role: 'member', email: null, displayName: null, kind: 'session' }, meta: {} } });
        }
        return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
      },
    };
    const rt = createRuntime({ baseUrl: 'http://test', transport });
    rt.sessionStore.getState().signIn({ accountId: 'u', workspaceId: 'A', role: 'org_owner', token: 't' });
    rt.queryClient.setQueryData(['nodes', 'A', 'tasks'], [tnode('a-secret', {})]);

    await performSwitchWorkspace(rt.client, rt.sessionStore, 'B');

    expect(rt.sessionStore.getState().auth?.workspaceId).toBe('B');
    expect(rt.sessionStore.getState().auth?.role).toBe('member'); // re-resolved from the server
    expect(rt.queryClient.getQueryData(['nodes', 'A', 'tasks'])).toBeUndefined(); // purged
  });
});
