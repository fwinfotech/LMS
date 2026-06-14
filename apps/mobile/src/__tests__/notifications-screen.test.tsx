import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 016 — the in-app notifications feed + the reminder-preferences display
 * (US3/US6). The api-client is mocked at the boundary. Covers: the feed renders
 * each delivery with kind/channel/status as TEXT; the empty state; a typed 403;
 * the preferences screen renders the effective lead-times + source + bounds; the
 * preferences read-only note.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

import { NotificationsListScreen } from '../screens/notifications/notifications-list-screen';
import { NotificationPreferencesScreen } from '../screens/notifications/notification-preferences-screen';

function logItem(over: Record<string, unknown> = {}) {
  return {
    id: 'n1',
    kind: 'MEETING_REMINDER',
    channel: 'EMAIL',
    state: 'DEFAULT',
    locale: 'en',
    status: 'SENT',
    dedupeKey: 'k1',
    sourceRef: 'm1',
    recipientRef: 'r1',
    recipientDisplayName: 'Asha',
    reason: null,
    correlationId: 'c1',
    createdAt: '2026-06-01T10:00:00.000Z',
    ...over,
  };
}

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  mockNavigate.mockReset();
  clearSession();
});

it('renders the notifications feed with kind/channel/status as text', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [logItem()], nextCursor: null }));

  renderWithProviders(<NotificationsListScreen />);

  expect(await screen.findByText('Meeting reminder')).toBeTruthy();
  expect(screen.getByText(/Email/)).toBeTruthy();
  expect(screen.getByText(/Sent/)).toBeTruthy();
});

it('shows the empty state when there are no notifications', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderWithProviders(<NotificationsListScreen />);

  expect(
    await screen.findByText('You have no notifications yet.'),
  ).toBeTruthy();
});

it('opens the preferences screen from the feed header', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderWithProviders(<NotificationsListScreen />);

  fireEvent.press(
    await screen.findByRole('button', { name: 'Reminder preferences' }),
  );

  expect(mockNavigate).toHaveBeenCalledWith('NotificationPreferences');
});

it('surfaces a typed 403 by code on the feed', async () => {
  signIn();
  mockGet.mockResolvedValue(fail(403, 'NOTIFICATION_READ_FORBIDDEN'));

  renderWithProviders(<NotificationsListScreen />);

  await waitFor(() =>
    expect(screen.getByText(/NOTIFICATION_READ_FORBIDDEN/)).toBeTruthy(),
  );
});

it('renders the reminder preferences with lead-times, source, and the read-only note', async () => {
  signIn();
  mockGet.mockResolvedValue(
    ok({
      offsetsMinutes: [60, 1440],
      source: 'ORG',
      verticalDefaultMinutes: [720],
      minMinutes: 5,
      maxMinutes: 43200,
      maxCount: 8,
    }),
  );

  renderWithProviders(<NotificationPreferencesScreen />);

  expect(await screen.findByText('60 min before')).toBeTruthy();
  expect(screen.getByText('1440 min before')).toBeTruthy();
  expect(screen.getByText('Set by your organization')).toBeTruthy();
  expect(
    screen.getByText(
      'Reminder lead times are managed by your organization administrator.',
    ),
  ).toBeTruthy();
});
