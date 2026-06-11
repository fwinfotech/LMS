import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { SessionsPage } from './sessions';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

function signIn() {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: null,
  });
}

const items = [
  {
    id: 'a1b054a0-0000-4000-8000-0000000000a1',
    userAgent: 'Firefox on Windows',
    createdAt: '2026-06-10T10:00:00.000Z',
    lastUsedAt: '2026-06-11T09:00:00.000Z',
    current: true,
  },
  {
    id: 'a1b054a0-0000-4000-8000-0000000000a2',
    userAgent: 'Chrome on Android',
    createdAt: '2026-06-09T08:00:00.000Z',
    lastUsedAt: '2026-06-10T07:00:00.000Z',
    current: false,
  },
];

it('lists sessions with a current-session marker and revokes one', async () => {
  let revokedId: string | null = null;
  server.use(
    http.get('/me/sessions', ({ response }) => response(200).json({ items })),
    http.delete('/me/sessions/{sessionId}', ({ params, response }) => {
      revokedId = params.sessionId;
      return response(204).empty();
    }),
  );

  signIn();
  renderPage(<SessionsPage />);

  expect(await screen.findByText(/Firefox on Windows/)).toBeInTheDocument();
  expect(screen.getByText('This session')).toBeInTheDocument();

  // Only the non-current session has a revoke button.
  const revokeButtons = screen.getAllByRole('button', {
    name: 'Sign out session',
  });
  expect(revokeButtons).toHaveLength(1);

  fireEvent.click(revokeButtons[0] as HTMLElement);
  await waitFor(() =>
    expect(revokedId).toBe('a1b054a0-0000-4000-8000-0000000000a2'),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Session signed out.',
  );
});

it('revokes all other sessions', async () => {
  let revokedAll = false;
  server.use(
    http.get('/me/sessions', ({ response }) => response(200).json({ items })),
    http.delete('/me/sessions', ({ response }) => {
      revokedAll = true;
      return response(204).empty();
    }),
  );

  signIn();
  renderPage(<SessionsPage />);

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Sign out all other sessions',
    }),
  );

  await waitFor(() => expect(revokedAll).toBe(true));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'All other sessions were signed out.',
  );
});

it('prompts to sign in without a session', () => {
  renderPage(<SessionsPage />);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Sign in to manage your account.',
  );
});
