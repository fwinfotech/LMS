import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { clearSession, getSession } from '../context/session-store';
import { fail, ok, renderWithProviders, testAccount } from '../test/test-utils';

/**
 * Feature 001 — sign-in with the MFA challenge step. The api-client is mocked at
 * the boundary; the screen + auth-context hooks are real. Covers: a plain
 * password sign-in that sets the session, the MFA branch that swaps to the
 * challenge step and completes, and a typed invalid-credentials error.
 */

const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { POST: (...args: unknown[]) => mockPost(...args) },
}));

import { LoginScreen } from '../screens/auth/login-screen';
const post = mockPost;

const ACCOUNT = testAccount();

afterEach(() => {
  post.mockReset();
  clearSession();
});

it('signs in with email + password and sets the session', async () => {
  post.mockResolvedValueOnce(
    ok({
      status: 'ok',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      account: ACCOUNT,
      membership: { organizationId: 'org-1', role: 'HOST' },
    }),
  );

  renderWithProviders(<LoginScreen />);

  fireEvent.changeText(screen.getByLabelText('Email address'), 'dr@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'pw');
  fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

  await waitFor(() => expect(getSession()).not.toBeNull());
  expect(getSession()?.account.email).toBe('dr@example.com');
});

it('branches to the MFA challenge step and completes the session', async () => {
  post
    .mockResolvedValueOnce(ok({ status: 'mfa_required', mfaToken: 'mfa-tok' }))
    .mockResolvedValueOnce(
      ok({
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        account: ACCOUNT,
        membership: { organizationId: 'org-1', role: 'HOST' },
      }),
    );

  renderWithProviders(<LoginScreen />);

  fireEvent.changeText(screen.getByLabelText('Email address'), 'dr@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'pw');
  fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

  // The MFA step appears.
  expect(await screen.findByText('Two-factor check')).toBeTruthy();

  fireEvent.changeText(screen.getByLabelText('Authenticator code'), '123456');
  fireEvent.press(screen.getByRole('button', { name: 'Verify' }));

  await waitFor(() => expect(getSession()).not.toBeNull());
  expect(getSession()?.accessToken).toBe('access-2');
});

it('shows a typed error on invalid credentials and keeps the user signed out', async () => {
  post.mockResolvedValueOnce(fail(401, 'INVALID_CREDENTIALS'));

  renderWithProviders(<LoginScreen />);

  fireEvent.changeText(screen.getByLabelText('Email address'), 'dr@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'wrong');
  fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(getSession()).toBeNull();
});
