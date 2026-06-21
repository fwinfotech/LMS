import { screen } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 002 — meeting list. With an active org membership the list renders
 * each meeting's title, type/status, and next-occurrence local time; the empty
 * state shows when there are none; without a membership a gate is shown. The
 * api-client is mocked at the boundary; navigation is real.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { MeetingsListScreen } from '../screens/meetings/meetings-list-screen';
const get = mockGet;

function signIn(membership: { organizationId: string; role: 'HOST' } | null) {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership,
  });
}

afterEach(() => {
  get.mockReset();
  clearSession();
});

it('renders the meeting list rows with type and status', async () => {
  signIn({ organizationId: 'org-1', role: 'HOST' });
  get.mockResolvedValue(
    ok({
      items: [
        {
          id: 'm1',
          type: 'SCHEDULED',
          status: 'SCHEDULED',
          title: 'Therapy intake',
          timezone: 'Asia/Kolkata',
          durationMinutes: 30,
          hostAccountId: 'a1',
          nextOccurrenceStartsAt: '2026-06-20T10:00:00.000Z',
          createdAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      nextCursor: null,
    }),
  );

  renderWithProviders(<MeetingsListScreen />);

  expect(await screen.findByText('Therapy intake')).toBeTruthy();
  expect(screen.getByText(/Scheduled/)).toBeTruthy();
});

it('shows the empty state when there are no meetings', async () => {
  signIn({ organizationId: 'org-1', role: 'HOST' });
  get.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderWithProviders(<MeetingsListScreen />);

  expect(await screen.findByText('You have no meetings yet.')).toBeTruthy();
});

it('gates the list when there is no active membership', () => {
  signIn(null);
  renderWithProviders(<MeetingsListScreen />);
  expect(
    screen.getByText('You are not a member of an organization yet.'),
  ).toBeTruthy();
});
