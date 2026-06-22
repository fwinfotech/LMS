// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { MembersView } from './members-view';

function setup(role: string) {
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      if (req.method === 'GET' && path === '/v1/workspaces/ws/members') {
        return Promise.resolve({
          status: 200,
          headers: {},
          body: { data: [{ accountId: 'a1', workspaceId: 'ws', role: 'member' }], meta: {} },
        });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  rt.sessionStore.getState().signIn({ accountId: 'me', workspaceId: 'ws', role, token: 't' });
  render(
    <RuntimeProvider runtime={rt}>
      <MembersView />
    </RuntimeProvider>,
  );
}

/**
 * FR-031: member-management affordances are gated by the SERVER-resolved role. A plain member sees a
 * blocked view (no member list, no invite form); an admin sees the management controls.
 */
describe('MembersView (US4)', () => {
  it('hides management affordances for a plain member', () => {
    setup('member');
    expect(screen.getByRole('note').textContent).toMatch(/admin role/i);
    expect(screen.queryByText('Invite')).toBeNull();
    expect(screen.queryByLabelText('Invite email')).toBeNull();
  });

  it('shows the member list + invite form for an org_admin', async () => {
    setup('org_admin');
    expect(screen.getByText('Invite')).toBeTruthy();
    expect(screen.getByLabelText('Invite email')).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Role for a1')).toBeTruthy());
  });
});
