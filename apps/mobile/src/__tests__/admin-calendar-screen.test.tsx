import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 019 — calendar connections. The api-client GET/POST are mocked. Covers: the
 * mock/no-live note, a connection renders status as TEXT, connecting issues the POST,
 * and a typed 409 (already connected).
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { AdminCalendarScreen } from '../screens/admin/calendar-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'OWNER' },
  });
}

function conn(over: Record<string, unknown> = {}) {
  return {
    id: 'cal1',
    provider: 'GOOGLE',
    status: 'CONNECTED',
    accountLabel: 'team@org',
    createdAt: '2026-06-01T10:00:00.000Z',
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearSession();
});

it('shows the mock note and a connection status as text', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [conn()] }));

  renderWithProviders(<AdminCalendarScreen />);

  expect(await screen.findByTestId('calendar-mock-note')).toBeTruthy();
  expect(
    await screen.findByTestId('calendar-status-cal1'),
  ).toHaveTextContent('Connected');
});

it('connects a provider (POST issued)', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [] }));
  mockPost.mockResolvedValue(ok(conn({ id: 'cal2' })));

  renderWithProviders(<AdminCalendarScreen />);

  await screen.findByText('No calendar connections.');
  fireEvent.press(screen.getByTestId('calendar-connect-submit'));

  await waitFor(() =>
    expect(mockPost).toHaveBeenCalledWith(
      '/orgs/{orgId}/integrations/calendar/connect',
      expect.objectContaining({ body: expect.objectContaining({ provider: 'GOOGLE' }) }),
    ),
  );
});

it('surfaces a typed 409 when already connected', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [] }));
  mockPost.mockResolvedValue(fail(409, 'CALENDAR_ALREADY_CONNECTED'));

  renderWithProviders(<AdminCalendarScreen />);

  await screen.findByText('No calendar connections.');
  fireEvent.press(screen.getByTestId('calendar-connect-submit'));

  await waitFor(() =>
    expect(screen.getByText(/CALENDAR_ALREADY_CONNECTED/)).toBeTruthy(),
  );
});
