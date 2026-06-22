// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createRuntime } from '../../lib/runtime';
import { RuntimeProvider } from '../../lib/runtime-context';
import { AdminConsole } from './admin-console';

type Handler = (path: string, method: string) => { status: number; body: unknown };

function setup(role: string, handler: Handler) {
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const { status, body } = handler(path, req.method);
      return Promise.resolve({ status, headers: {}, body });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'me', workspaceId: 'ws', role, token: 't' });
  render(
    <RuntimeProvider runtime={rt}>
      <AdminConsole />
    </RuntimeProvider>,
  );
  return rt;
}

const ok = (data: unknown) => ({ status: 200, body: { data, meta: {} } });

describe('AdminConsole (057 US7, FR-041/FR-042, Art. III/IX)', () => {
  it('a non-admin sees no privileged affordances (denial notice, never a blank screen)', () => {
    setup('member', () => ok([]));
    expect(screen.getByRole('alert').textContent).toMatch(/do not have access/i);
    // No privileged panel nav appears.
    expect(screen.queryByText('Identity (SSO/SCIM)')).toBeNull();
    expect(screen.queryByText('Compliance')).toBeNull();
  });

  it('an org_admin sees privileged panels (advisory affordances), not the owner-only compliance panel', () => {
    setup('org_admin', () => ok([]));
    expect(screen.getByRole('button', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Identity (SSO/SCIM)' })).toBeTruthy();
    // Compliance is org_owner-only.
    expect(screen.queryByRole('button', { name: 'Compliance' })).toBeNull();
  });

  it('an org_owner sees the compliance panel', () => {
    setup('org_owner', () => ok([]));
    expect(screen.getByRole('button', { name: 'Compliance' })).toBeTruthy();
  });

  it('a panel renders an error banner on a failed request (never a blank screen, Art. IX)', async () => {
    setup('org_admin', (path) => {
      if (path.includes('/members')) return { status: 500, body: { error: { code: 'INTERNAL', message: 'boom' }, meta: {} } };
      return ok([]);
    });
    // The default panel is Members; its failed load surfaces a banner.
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });

  it('a 401 triggers exactly one refresh+retry, never a loop (Art. IX)', async () => {
    let refreshCalls = 0;
    let membersCalls = 0;
    const rt = setup('org_admin', (path, method) => {
      if (path.includes('/auth/refresh')) {
        refreshCalls += 1;
        return { status: 200, body: { data: { token: 't2', accountId: 'me' }, meta: {} } };
      }
      if (path.includes('/members') && method === 'GET') {
        membersCalls += 1;
        // First call 401s (stale token); after the single refresh, the retry succeeds.
        return membersCalls === 1
          ? { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'expired' }, meta: {} } }
          : ok([{ accountId: 'a', workspaceId: 'ws', role: 'member' }]);
      }
      return ok([]);
    });
    expect(rt).toBeTruthy();
    await waitFor(() => expect(membersCalls).toBeGreaterThanOrEqual(2));
    // Exactly one refresh, and the members call retried exactly once (no loop).
    expect(refreshCalls).toBe(1);
    expect(membersCalls).toBe(2);
    vi.restoreAllMocks();
  });
});
