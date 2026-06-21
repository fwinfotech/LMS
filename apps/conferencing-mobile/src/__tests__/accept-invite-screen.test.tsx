import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { clearSession, getSession, setSession } from '../context/session-store';
import { fail, ok, renderScreenWithParams, testAccount } from '../test/test-utils';

/**
 * Feature 001 — accept-invite. The token rides the route params (deep link);
 * the public preview renders, and a signed-in invited account accepts and adopts
 * the new membership. The api-client is mocked at the boundary.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { AcceptInviteScreen } from '../screens/auth/accept-invite-screen';
const get = mockGet;
const post = mockPost;

afterEach(() => {
  get.mockReset();
  post.mockReset();
  clearSession();
});

function signedIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount({ email: 'inv@example.com', displayName: 'Inv' }),
    membership: null,
  });
}

it('previews an invitation from the deep-link token', async () => {
  get.mockResolvedValue(
    ok({
      organizationName: 'Acme Health',
      role: 'HOST',
      email: 'inv@example.com',
      status: 'PENDING',
      expiresAt: '2026-07-01T00:00:00.000Z',
    }),
  );

  renderScreenWithParams(AcceptInviteScreen, { token: 'invite-tok' });

  expect(await screen.findByText('Acme Health')).toBeTruthy();
  expect(screen.getByText('Practitioner')).toBeTruthy();
  expect(screen.getByText('inv@example.com')).toBeTruthy();
});

it('accepts the invitation and adopts the new membership', async () => {
  signedIn();
  get.mockResolvedValue(
    ok({
      organizationName: 'Acme Health',
      role: 'HOST',
      email: 'inv@example.com',
      status: 'PENDING',
      expiresAt: '2026-07-01T00:00:00.000Z',
    }),
  );
  post.mockResolvedValue(
    ok({
      organization: { id: 'org-9', name: 'Acme Health' },
      membership: {
        id: 'm1',
        accountId: 'a1',
        displayName: 'Inv',
        email: 'inv@example.com',
        role: 'HOST',
        status: 'ACTIVE',
        mfaEnabled: false,
        createdAt: '2026-06-01T00:00:00.000Z',
        revokedAt: null,
      },
    }),
  );

  renderScreenWithParams(AcceptInviteScreen, { token: 'invite-tok' });

  fireEvent.press(await screen.findByRole('button', { name: 'Accept invitation' }));

  await waitFor(() => expect(getSession()?.membership?.organizationId).toBe('org-9'));
  expect(await screen.findByText('You joined Acme Health as Practitioner.')).toBeTruthy();
});

it('shows a typed error for an expired/invalid token', async () => {
  get.mockResolvedValue(fail(410, 'INVITATION_EXPIRED'));

  renderScreenWithParams(AcceptInviteScreen, { token: 'old-tok' });

  expect(await screen.findByRole('alert')).toBeTruthy();
});
