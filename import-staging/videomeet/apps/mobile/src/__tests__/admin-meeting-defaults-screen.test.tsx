import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 014 — the meeting-defaults editor. Covers: the form seeds from the
 * server defaults + source line, an Admin can save (PUT issued with the edited
 * value), and a read-only role (Auditor) sees the controls disabled with no save.
 */

const mockGet = jest.fn();
const mockPut = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
  },
}));

import { AdminMeetingDefaultsScreen } from '../screens/admin/meeting-defaults-screen';

function signInAs(role: 'ADMIN' | 'AUDITOR') {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role },
  });
}

function defaultsDto(over: Record<string, unknown> = {}) {
  return {
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'DEFAULT',
    chatEnabled: true,
    screenSharePolicy: 'HOST_ONLY',
    reminderOffsetsMinutes: [60],
    source: 'ORG',
    updatedByAccountId: null,
    updatedAt: null,
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
  clearSession();
});

it('seeds the form from server defaults and saves an edit (Admin)', async () => {
  signInAs('ADMIN');
  mockGet.mockResolvedValue(ok(defaultsDto()));
  mockPut.mockResolvedValue(ok(defaultsDto({ admissionPolicy: 'OPEN' })));

  renderWithProviders(<AdminMeetingDefaultsScreen />);

  expect(
    await screen.findByText('These defaults are set by your organization.'),
  ).toBeTruthy();

  // Switch admission to Open, then save.
  fireEvent.press(screen.getByRole('button', { name: 'Open' }));
  fireEvent.press(screen.getByRole('button', { name: 'Save defaults' }));

  await waitFor(() =>
    expect(mockPut).toHaveBeenCalledWith(
      '/orgs/{orgId}/admin/meeting-defaults',
      expect.objectContaining({
        body: expect.objectContaining({ admissionPolicy: 'OPEN' }),
      }),
    ),
  );
});

it('disables the controls and hides save for a read-only role', async () => {
  signInAs('AUDITOR');
  mockGet.mockResolvedValue(ok(defaultsDto()));

  renderWithProviders(<AdminMeetingDefaultsScreen />);

  // Wait for the data-seeded form (the admission chips) to render.
  const openChip = await screen.findByRole('button', { name: 'Open' });
  expect(
    screen.getByText('Your role can view but not change these defaults.'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save defaults' })).toBeNull();
  expect(openChip.props.accessibilityState.disabled).toBe(true);
});
