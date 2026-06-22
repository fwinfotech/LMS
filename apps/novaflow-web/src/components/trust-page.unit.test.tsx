// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { TrustPage } from './trust-page';

function setup(routes: Record<string, { status: number; body: unknown }>) {
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const r = routes[path];
      if (r) return Promise.resolve({ status: r.status, headers: {}, body: r.body });
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'me', workspaceId: 'ws', role: 'org_admin', token: 't' });
  render(
    <RuntimeProvider runtime={rt}>
      <TrustPage />
    </RuntimeProvider>,
  );
}

describe('TrustPage (042 US4)', () => {
  it('shows head-hash + count, and verifies clean', async () => {
    setup({
      '/v1/audit/head': { status: 200, body: { data: { headHash: 'abc123', count: 4 }, meta: {} } },
      '/v1/audit/verify': { status: 200, body: { data: { ok: true }, meta: {} } },
    });
    await waitFor(() => expect(screen.getByText('abc123')).toBeTruthy());
    expect(screen.getByText('4')).toBeTruthy();
    fireEvent.click(screen.getByText('Verify chain'));
    await waitFor(() => expect(screen.getByText(/Chain verified/)).toBeTruthy());
  });

  it('shows "verification failed at entry N" on a forged chain', async () => {
    setup({
      '/v1/audit/head': { status: 200, body: { data: { headHash: 'abc', count: 5 }, meta: {} } },
      '/v1/audit/verify': { status: 200, body: { data: { ok: false, brokenAt: 3 }, meta: {} } },
    });
    await waitFor(() => expect(screen.getByText('abc')).toBeTruthy());
    fireEvent.click(screen.getByText('Verify chain'));
    await waitFor(() => expect(screen.getByText(/verification failed at entry 3/i)).toBeTruthy());
  });

  it('shows an authz error banner (never a blank screen)', async () => {
    setup({
      '/v1/audit/head': { status: 403, body: { error: { code: 'FORBIDDEN', message: 'no' }, meta: {} } },
    });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('FORBIDDEN');
  });

  it('shows the empty state for a workspace with no entries', async () => {
    setup({
      '/v1/audit/head': { status: 200, body: { data: { headHash: null, count: 0 }, meta: {} } },
    });
    await waitFor(() => expect(screen.getByText(/No entries yet/)).toBeTruthy());
  });
});
