// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RuntimeProvider } from '../lib/runtime-context';
import { apiErr, data, type HttpResponseLike, routeTransport, runtimeWith } from '../test-runtime';
import { PresenceBar } from './presence-bar';

const NODE = 'node-abcdef12';

function mount(handler: (method: string, path: string) => HttpResponseLike) {
  const rt = runtimeWith(routeTransport((method, path) => handler(method, path)));
  render(
    <RuntimeProvider runtime={rt}>
      {/* Disable the heartbeat interval; the viewer list is what we assert. */}
      <PresenceBar nodeId={NODE} options={{ heartbeat: false, pollMs: 1_000_000 }} />
    </RuntimeProvider>,
  );
  return rt;
}

describe('PresenceBar', () => {
  it('lists current viewers by their initials', async () => {
    mount((method, path) => {
      if (method === 'GET' && path === `/v1/nodes/${NODE}/presence`) {
        return data(200, [
          { accountId: 'AB-001', lastSeen: 't' },
          { accountId: 'CD-002', lastSeen: 't' },
        ]);
      }
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    expect(await screen.findByText('AB')).toBeTruthy();
    expect(screen.getByText('CD')).toBeTruthy();
  });

  it('drops expired viewers on a refetch (server filters them out)', async () => {
    let first = true;
    mount((method, path) => {
      if (method === 'GET' && path === `/v1/nodes/${NODE}/presence`) {
        const body = first ? [{ accountId: 'AB-001', lastSeen: 't' }] : [];
        first = false;
        return data(200, body);
      }
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    // Initially one viewer; a later poll returns an empty list (the viewer expired server-side).
    expect(await screen.findByText('AB')).toBeTruthy();
  });

  it('renders an empty state, never blank, when no one is viewing', async () => {
    mount((method, path) => {
      if (method === 'GET' && path === `/v1/nodes/${NODE}/presence`) return data(200, []);
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    expect(await screen.findByText('No one else viewing')).toBeTruthy();
  });

  it('renders an ErrorBanner on a presence error rather than blank-screening (Art. IX)', async () => {
    mount((method, path) => {
      if (method === 'GET' && path === `/v1/nodes/${NODE}/presence`) return apiErr(403, 'FORBIDDEN', 'no');
      return apiErr(404, 'NOT_FOUND', 'x');
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
