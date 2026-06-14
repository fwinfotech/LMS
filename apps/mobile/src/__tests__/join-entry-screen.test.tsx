import { fireEvent, screen } from '@testing-library/react-native';
import { ok, fail, renderScreenWithParams } from '../test/test-utils';
import { clearGuestToken } from '../context/guest-store';

/**
 * Feature 002 — join-by-link entry. A participant token resolves to an OPEN
 * meeting and shows the display-name-only join form; a host token resolves to
 * the host continue affordance; an invalid token surfaces a typed refusal. The
 * api-client is mocked at the boundary.
 */

const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { POST: (...args: unknown[]) => mockPost(...args) },
}));

import { JoinEntryScreen } from '../screens/join/join-entry-screen';
const post = mockPost;

const PUBLIC_MEETING = {
  id: 'm1',
  title: 'Intake',
  timezone: 'Asia/Kolkata',
  durationMinutes: 30,
  occurrenceId: null,
};

afterEach(() => {
  post.mockReset();
  clearGuestToken();
});

it('resolves a participant token and shows the display-name join form', async () => {
  post.mockImplementation((path: string) => {
    if (path === '/join/resolve') {
      return Promise.resolve(
        ok({
          meeting: PUBLIC_MEETING,
          role: 'PARTICIPANT',
          joinState: 'OPEN',
          startsAt: '2026-06-20T10:00:00.000Z',
          timezone: 'Asia/Kolkata',
        }),
      );
    }
    return Promise.resolve(fail(400, 'UNEXPECTED'));
  });

  renderScreenWithParams(JoinEntryScreen, { token: 'participant-token' });

  expect(await screen.findByText('The meeting is open — join now.')).toBeTruthy();
  expect(screen.getByLabelText('Your display name')).toBeTruthy();
});

it('resolves a host token and shows the host continue affordance', async () => {
  post.mockImplementation((path: string) => {
    if (path === '/join/resolve') {
      return Promise.resolve(
        ok({
          meeting: PUBLIC_MEETING,
          role: 'HOST',
          joinState: 'OPEN',
          startsAt: '2026-06-20T10:00:00.000Z',
          timezone: 'Asia/Kolkata',
        }),
      );
    }
    return Promise.resolve(fail(400, 'UNEXPECTED'));
  });

  renderScreenWithParams(JoinEntryScreen, { token: 'host-token' });

  expect(
    await screen.findByRole('button', { name: 'Continue as practitioner' }),
  ).toBeTruthy();
});

it('shows a typed refusal for an invalid/revoked token', async () => {
  post.mockResolvedValue(fail(404, 'JOIN_LINK_NOT_FOUND'));

  renderScreenWithParams(JoinEntryScreen, { token: 'bad-token' });

  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('lets the user paste a link/token when none is provided', () => {
  renderScreenWithParams(JoinEntryScreen, {});
  expect(screen.getByLabelText('Join link or token')).toBeTruthy();
  // Continue is disabled until a token-like value is entered.
  fireEvent.changeText(
    screen.getByLabelText('Join link or token'),
    'https://app/join/abc123',
  );
  expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
});
