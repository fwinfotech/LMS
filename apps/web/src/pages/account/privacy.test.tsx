import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, getSession, setSession } from '../../hooks/use-auth';
import { PrivacyPage } from './privacy';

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

function termsHandler(accepted: { termsVersion: string; acceptedAt: string }[]) {
  return http.get('/me/terms', ({ response }) =>
    response(200).json({ currentVersion: '2026-06-01', accepted }),
  );
}

it('shows terms history and re-accepts the current version', async () => {
  let acceptedVersion: string | null = null;
  server.use(
    termsHandler([
      { termsVersion: '2025-01-01', acceptedAt: '2025-01-02T00:00:00.000Z' },
    ]),
    http.post('/me/terms/accept', async ({ request, response }) => {
      const body = await request.json();
      acceptedVersion = body.termsVersion;
      return response(201).json({});
    }),
  );

  signIn();
  renderPage(<PrivacyPage />);

  expect(
    await screen.findByText('Current version: 2026-06-01'),
  ).toBeInTheDocument();
  expect(screen.getByText(/Accepted version 2025-01-01/)).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole('button', { name: 'Accept current terms' }),
  );
  await waitFor(() => expect(acceptedVersion).toBe('2026-06-01'));
});

it('prepares and renders the data export (no secrets surface)', async () => {
  server.use(
    termsHandler([]),
    http.get('/me/export', ({ response }) =>
      response(200).json({
        profile: { email: 'user@example.test', displayName: 'Test User' },
        membership: null,
        invitations: [],
        termsAcceptances: [],
        sessions: [],
      }),
    ),
  );

  signIn();
  renderPage(<PrivacyPage />);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Prepare my data export' }),
  );

  expect(await screen.findByText(/Your export is ready below/)).toBeInTheDocument();
  expect(
    screen.getByLabelText('Exported data (JSON)').textContent,
  ).toContain('user@example.test');
});

it('erases the account with password confirmation and signs out', async () => {
  server.use(
    termsHandler([]),
    http.post('/me/erasure', ({ response }) =>
      response(200).json({ erased: true }),
    ),
  );

  signIn();
  renderPage(<PrivacyPage />);

  fireEvent.change(
    await screen.findByLabelText('Confirm with your password'),
    { target: { value: 'a-long-enough-password' } },
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Permanently delete my account' }),
  );

  expect(
    await screen.findByText('Your account has been erased.'),
  ).toBeInTheDocument();
  expect(getSession()).toBeNull();
});

it('renders the typed LAST_OWNER refusal for a sole owner', async () => {
  server.use(
    termsHandler([]),
    http.post('/me/erasure', ({ response }) =>
      response.untyped(apiError(409, 'LAST_OWNER')),
    ),
  );

  signIn();
  renderPage(<PrivacyPage />);

  fireEvent.change(
    await screen.findByLabelText('Confirm with your password'),
    { target: { value: 'a-long-enough-password' } },
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Permanently delete my account' }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'must keep at least one owner',
  );
});
