import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { clearSession, getSession, setSession } from '../context/session-store';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';

/**
 * Feature 001 — account: org context display + sign-out. Shows the signed-in
 * account, the active org + role, and clears the session on sign-out. The
 * api-client is mocked at the boundary.
 */

const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { POST: (...args: unknown[]) => mockPost(...args) },
}));

import { AccountScreen } from '../screens/account/account-screen';
const post = mockPost;

afterEach(() => {
  post.mockReset();
  clearSession();
});

it('shows the signed-in account, active org and role', () => {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });

  renderWithProviders(<AccountScreen />);

  expect(screen.getByText('Signed in as Dr Rao')).toBeTruthy();
  expect(screen.getByText('dr@example.com')).toBeTruthy();
  expect(screen.getByText('Practitioner')).toBeTruthy();
});

it('signs out and clears the session', async () => {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
  post.mockResolvedValue(ok({}));

  renderWithProviders(<AccountScreen />);

  fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

  await waitFor(() => expect(getSession()).toBeNull());
});
