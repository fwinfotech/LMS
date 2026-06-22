// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { ActivityFeed } from './activity-feed';

const item = (over: Record<string, unknown>) => ({
  id: 'audit:1',
  kind: 'audit',
  actorId: 'alice',
  action: 'node.created',
  target: 'n1',
  description: 'alice created n1',
  created: '2026-06-20T00:00:01.000Z',
  seq: 1,
  deepLink: null,
  ...over,
});

function setup(body: unknown, status = 200) {
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      if (path.startsWith('/v1/activity')) return Promise.resolve({ status, headers: {}, body });
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'me', workspaceId: 'ws', role: 'member', token: 't' });
  render(
    <RuntimeProvider runtime={rt}>
      <ActivityFeed />
    </RuntimeProvider>,
  );
}

describe('ActivityFeed (042 US3)', () => {
  it('renders the stream in order', async () => {
    setup({
      data: [
        item({ id: 'audit:2', seq: 2, created: '2026-06-20T00:00:02.000Z', description: 'alice updated n2' }),
        item({ id: 'audit:1', seq: 1, description: 'alice created n1' }),
      ],
      meta: { nextCursor: null },
    });
    await waitFor(() => expect(screen.getByText('alice updated n2')).toBeTruthy());
    expect(screen.getByText('alice created n1')).toBeTruthy();
  });

  it('a document item renders a deep-link href /history?doc=&version=', async () => {
    setup({
      data: [item({ id: 'op:doc-1:5', kind: 'doc', action: 'doc.op.committed', target: 'doc-1', description: 'bob edited document doc-1', deepLink: { docId: 'doc-1', version: 5 } })],
      meta: { nextCursor: null },
    });
    await waitFor(() => expect(screen.getByText('bob edited document doc-1')).toBeTruthy());
    const link = screen.getByText('bob edited document doc-1').closest('a');
    expect(link?.getAttribute('href')).toBe('/history?doc=doc-1&version=5');
  });

  it('a removed/pseudonymized actor renders a placeholder label (FR-023)', async () => {
    setup({
      data: [item({ id: 'audit:9', seq: 9, actorId: null, description: 'a removed member created n9' })],
      meta: { nextCursor: null },
    });
    await waitFor(() => expect(screen.getByText('a removed member')).toBeTruthy());
  });

  it('shows an error banner (not a blank screen) on failure', async () => {
    setup({ error: { code: 'INTERNAL', message: 'boom' }, meta: {} }, 500);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('INTERNAL');
  });
});
