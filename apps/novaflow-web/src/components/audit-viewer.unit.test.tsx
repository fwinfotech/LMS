// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { AuditViewer } from './audit-viewer';

const entry = (seq: number, action: string) => ({
  seq,
  id: `a${seq}`,
  workspaceId: 'ws',
  actorId: 'acc-1',
  action,
  target: `n${seq}`,
  payload: { id: `n${seq}` },
  prevHash: null,
  hash: `h${seq}`,
  created: '2026-06-20T00:00:00.000Z',
});

function setup(handler: (path: string) => { status: number; body: unknown }) {
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const { status, body } = handler(path);
      return Promise.resolve({ status, headers: {}, body });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'me', workspaceId: 'ws', role: 'org_admin', token: 't' });
  render(
    <RuntimeProvider runtime={rt}>
      <AuditViewer />
    </RuntimeProvider>,
  );
}

describe('AuditViewer (042 US2)', () => {
  it('renders ledger rows', async () => {
    setup(() => ({ status: 200, body: { data: [entry(1, 'node.created'), entry(2, 'node.updated')], meta: { nextCursor: null } } }));
    await waitFor(() => expect(screen.getByText('node.created')).toBeTruthy());
    expect(screen.getByText('node.updated')).toBeTruthy();
  });

  it('re-queries on a filter change', async () => {
    const seen: string[] = [];
    setup((path) => {
      seen.push(path);
      const action = /action=([^&]+)/.exec(path)?.[1];
      const rows = action === 'node.deleted' ? [entry(3, 'node.deleted')] : [entry(1, 'node.created')];
      return { status: 200, body: { data: rows, meta: { nextCursor: null } } };
    });
    await waitFor(() => expect(screen.getByText('node.created')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Filter by action'), { target: { value: 'node.deleted' } });
    fireEvent.click(screen.getByText('Search'));
    await waitFor(() => expect(screen.getByText('node.deleted')).toBeTruthy());
    expect(seen.some((p) => p.includes('action=node.deleted'))).toBe(true);
  });

  it('shows an error banner (not a blank screen) on a request failure', async () => {
    setup(() => ({ status: 403, body: { error: { code: 'FORBIDDEN', message: 'no' }, meta: {} } }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('FORBIDDEN');
  });
});
