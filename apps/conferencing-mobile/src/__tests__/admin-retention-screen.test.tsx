import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { clearSession, setSession } from '../context/session-store';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';

/**
 * Feature 014 — the retention editor. Covers: each data class renders its mode +
 * source as TEXT, and an Admin can edit a class to a number of days (PUT issued with
 * the data class + mode DAYS + retentionDays).
 */

const mockGet = jest.fn();
const mockPut = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
  },
}));

import { AdminRetentionScreen } from '../screens/admin/retention-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'ADMIN' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
  clearSession();
});

it('renders classes and saves a days edit for a class', async () => {
  signIn();
  mockGet.mockResolvedValue(
    ok({
      items: [
        {
          dataClass: 'CHAT',
          mode: 'DAYS',
          retentionDays: 30,
          source: 'ORG',
          minDays: 1,
          maxDays: 365,
        },
      ],
    }),
  );
  mockPut.mockResolvedValue(
    ok({
      dataClass: 'CHAT',
      mode: 'DAYS',
      retentionDays: 90,
      source: 'ORG',
      minDays: 1,
      maxDays: 365,
    }),
  );

  renderWithProviders(<AdminRetentionScreen />);

  expect(await screen.findByText('Chat messages')).toBeTruthy();
  expect(screen.getByText('Set by your organization')).toBeTruthy();

  fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.changeText(screen.getByLabelText('Retention days'), '90');
  fireEvent.press(screen.getByRole('button', { name: 'Save days' }));

  await waitFor(() =>
    expect(mockPut).toHaveBeenCalledWith(
      '/orgs/{orgId}/admin/retention/{dataClass}',
      expect.objectContaining({
        params: { path: { orgId: 'org-1', dataClass: 'CHAT' } },
        body: { mode: 'DAYS', retentionDays: 90 },
      }),
    ),
  );
});
