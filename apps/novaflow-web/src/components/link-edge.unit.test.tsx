// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { LinkEdge } from './link-edge';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

/** Runtime with a capturing transport, signed in at `role`. POST /v1/edges succeeds unless `fail`. */
function setup(role: string, fail = false) {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (req.method === 'POST' && path === '/v1/edges') {
        if (fail) {
          return Promise.resolve({ status: 422, headers: {}, body: { error: { code: 'VALIDATION_FAILED', message: 'Edge endpoints must both exist' }, meta: {} } });
        }
        return Promise.resolve({ status: 201, headers: {}, body: { data: { id: 'e1', workspaceId: 'ws-1', from: body.from, to: body.to, type: body.type, properties: {}, created: 't', deleted: null }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role });
  render(
    <RuntimeProvider runtime={rt}>
      <LinkEdge from="n1" />
    </RuntimeProvider>,
  );
  return requests;
}

describe('LinkEdge', () => {
  it('blocks submission and shows inline validation until both target and type are set; sends no request', async () => {
    const requests = setup('member');
    fireEvent.click(screen.getByText('Link'));
    expect(await screen.findByText(/Select a target node and an edge type/)).toBeTruthy();
    expect(requests.some((r) => r.method === 'POST')).toBe(false);

    // Target only — still blocked.
    fireEvent.change(screen.getByLabelText('Target node id'), { target: { value: 'n2' } });
    fireEvent.click(screen.getByText('Link'));
    expect(requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('creates the edge once both target and type are selected', async () => {
    const requests = setup('member');
    fireEvent.change(screen.getByLabelText('Target node id'), { target: { value: 'n2' } });
    fireEvent.change(screen.getByLabelText('Edge type'), { target: { value: 'depends_on' } });
    fireEvent.click(screen.getByText('Link'));
    await waitFor(() => {
      const post = requests.find((r) => r.method === 'POST' && r.path === '/v1/edges');
      expect(post?.body).toMatchObject({ from: 'n1', to: 'n2', type: 'depends_on' });
    });
  });

  it('renders an error banner (no blank screen) when the create is rejected', async () => {
    setup('member', true);
    fireEvent.change(screen.getByLabelText('Target node id'), { target: { value: 'n2' } });
    fireEvent.change(screen.getByLabelText('Edge type'), { target: { value: 'depends_on' } });
    fireEvent.click(screen.getByText('Link'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('VALIDATION_FAILED');
  });

  it('draws its edge-type options from the system edge types', () => {
    setup('member');
    const select = screen.getByLabelText('Edge type') as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value);
    expect(values).toContain('depends_on');
    expect(values).toContain('blocks');
    expect(values).toContain('relates_to');
  });

  it('is hidden when the session role lacks edge:create (guest)', () => {
    setup('guest');
    expect(screen.queryByText('Link')).toBeNull();
    expect(screen.queryByLabelText('Edge type')).toBeNull();
  });
});
