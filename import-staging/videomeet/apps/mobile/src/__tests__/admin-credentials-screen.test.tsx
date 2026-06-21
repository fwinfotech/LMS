import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 019 — machine credentials. The api-client GET/POST are mocked. Covers: a
 * credential renders with status as TEXT (never the secret); issuing shows the
 * plaintext secret EXACTLY ONCE in the copy-once panel; a typed 403 (over-scope).
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { AdminCredentialsScreen } from '../screens/admin/credentials-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'OWNER' },
  });
}

function credItem(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    keyId: 'key_abc',
    kind: 'API_KEY',
    label: 'CI bot',
    mappedRole: 'HOST',
    permissionSubset: [],
    status: 'ACTIVE',
    lastUsedAt: null,
    expiresAt: null,
    createdAt: '2026-06-01T10:00:00.000Z',
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearSession();
});

it('lists credentials with status text and never the secret', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [credItem()], nextCursor: null }));

  renderWithProviders(<AdminCredentialsScreen />);

  expect(
    await screen.findByTestId('credential-status-c1'),
  ).toHaveTextContent('Active');
  // No secret panel until one is issued.
  expect(screen.queryByTestId('credential-secret-panel')).toBeNull();
});

it('shows the issued secret exactly once in the copy-once panel', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));
  mockPost.mockResolvedValue(
    ok({
      id: 'c2',
      keyId: 'key_new',
      kind: 'API_KEY',
      label: 'New',
      mappedRole: 'HOST',
      permissionSubset: [],
      status: 'ACTIVE',
      secret: 'sk_live_secret_value',
      expiresAt: null,
      createdAt: '2026-06-12T10:00:00.000Z',
    }),
  );

  renderWithProviders(<AdminCredentialsScreen />);

  fireEvent.changeText(await screen.findByLabelText('Label'), 'New');
  fireEvent.press(screen.getByTestId('credential-issue-submit'));

  await waitFor(() =>
    expect(screen.getByTestId('credential-secret-panel')).toBeTruthy(),
  );
  expect(screen.getByText('sk_live_secret_value')).toBeTruthy();
  expect(
    screen.getByText('Copy this now — it will not be shown again.'),
  ).toBeTruthy();
});

it('surfaces a typed 403 on issue (over-scope)', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));
  mockPost.mockResolvedValue(fail(403, 'INTEGRATION_SCOPE_EXCEEDS_ISSUER'));

  renderWithProviders(<AdminCredentialsScreen />);

  fireEvent.changeText(await screen.findByLabelText('Label'), 'Bad');
  fireEvent.press(screen.getByTestId('credential-issue-submit'));

  await waitFor(() =>
    expect(
      screen.getByText(/INTEGRATION_SCOPE_EXCEEDS_ISSUER/),
    ).toBeTruthy(),
  );
});
