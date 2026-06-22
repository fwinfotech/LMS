// @vitest-environment jsdom
import type { Transport } from '@repo/novaflow-api-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createRuntime } from '../lib/runtime';
import { RuntimeProvider } from '../lib/runtime-context';
import { SignIn } from './sign-in';

interface Captured {
  method: string;
  path: string;
  body: unknown;
}

function setup() {
  const requests: Captured[] = [];
  const transport: Transport = {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      requests.push({ method: req.method, path, body });
      if (req.method === 'POST' && path === '/v1/auth/login') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { token: 'tok', accountId: 'acc', email: body.email, expires: 't' }, meta: {} } });
      }
      if (req.method === 'GET' && path === '/v1/auth/me') {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { accountId: 'acc', workspaceId: 'ws', role: 'member', email: 'a@b.co', displayName: null, kind: 'session' }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'x' }, meta: {} } });
    },
  };
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  render(
    <RuntimeProvider runtime={rt}>
      <SignIn />
    </RuntimeProvider>,
  );
  return { requests, rt };
}

/**
 * SC-003 / FR-030: the sign-in form exposes ZERO role/account/workspace-SELECTION controls (no role
 * picker). The server is the sole authority on role — the client only submits email + secret.
 */
describe('SignIn (US1)', () => {
  it('exposes NO role-selection control (no <select>, no role/account input)', () => {
    setup();
    // No dropdowns at all (the old role picker was a <select>).
    expect(document.querySelectorAll('select').length).toBe(0);
    // No "Role" or "Account ID" labels.
    expect(screen.queryByText(/^Role$/)).toBeNull();
    expect(screen.queryByText(/Account ID/i)).toBeNull();
    // The role/account/workspace pickers of the old dev form are gone.
    expect(screen.queryByText('Enter workspace')).toBeNull();
  });

  it('submits email + secret to the login endpoint and resolves role from the server', async () => {
    const { requests } = setup();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@test.dev' } });
    fireEvent.change(screen.getByLabelText('Secret'), { target: { value: 'sup3rsecret' } });
    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: 'ws' } });
    fireEvent.click(screen.getByText('Sign in'));

    await waitFor(() => {
      const login = requests.find((r) => r.path === '/v1/auth/login');
      expect(login?.body).toMatchObject({ email: 'user@test.dev', secret: 'sup3rsecret' });
    });
    // The form never sends a role — it comes from /v1/auth/me.
    const login = requests.find((r) => r.path === '/v1/auth/login');
    expect((login?.body as Record<string, unknown>).role).toBeUndefined();
    await waitFor(() => expect(requests.some((r) => r.path === '/v1/auth/me')).toBe(true));
  });
});
