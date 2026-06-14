import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  ok,
  fail,
  renderScreenWithParams,
  testAccount,
} from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 002 — meeting detail. Renders metadata in viewer-local time, the
 * read-only join-link panel (raw tokens are issuance-only), the start/end
 * controls (typed 409 INVALID_MEETING_STATE), a cancel-with-confirm, and a route
 * into the host waiting-room console (feature 003). The api-client is mocked at
 * the boundary so every write is driven without a live server.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

import { MeetingDetailScreen } from '../screens/meetings/meeting-detail-screen';
const get = mockGet;
const post = mockPost;

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

function meeting(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    organizationId: 'org-1',
    type: 'SCHEDULED',
    status: 'SCHEDULED',
    title: 'Intake',
    timezone: 'Asia/Kolkata',
    durationMinutes: 30,
    hostAccountId: 'a1',
    createdByAccountId: 'a1',
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'grid',
    templateId: null,
    requiredSteps: [],
    recurrence: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    startedAt: null,
    endedAt: null,
    cancelledAt: null,
    ...over,
  };
}

function joinLinks(over: Record<string, unknown> = {}) {
  return {
    items: [
      {
        id: 'l1',
        role: 'PARTICIPANT',
        meetingId: 'm1',
        occurrenceId: null,
        validFrom: '2026-06-01T00:00:00.000Z',
        validUntil: '2026-06-21T00:00:00.000Z',
        revokedAt: null,
        ...over,
      },
    ],
  };
}

/** Wire GET to serve the meeting + join-links reads by path suffix. */
function serveReads(meetingOver: Record<string, unknown> = {}): void {
  get.mockImplementation((path: string) => {
    if (path.endsWith('/join-links')) return Promise.resolve(ok(joinLinks()));
    return Promise.resolve(ok({ meeting: meeting(meetingOver) }));
  });
}

afterEach(() => {
  get.mockReset();
  post.mockReset();
  mockNavigate.mockReset();
  clearSession();
});

it('renders the metadata and the read-only join-link panel', async () => {
  signIn();
  serveReads();

  renderScreenWithParams(MeetingDetailScreen, { meetingId: 'm1' });

  expect(await screen.findByText('Intake')).toBeTruthy();
  expect(screen.getByText('Asia/Kolkata')).toBeTruthy();
  // The link row shows the role but never the raw token (issuance-only).
  expect(screen.getByText('Participant')).toBeTruthy();
  expect(screen.queryByText(/token/i)).toBeNull();
});

it('starts a scheduled meeting and announces the new state', async () => {
  signIn();
  serveReads();
  post.mockResolvedValue(ok({ meeting: meeting({ status: 'STARTED' }) }));

  renderScreenWithParams(MeetingDetailScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Start meeting' }));

  expect(await screen.findByText('Meeting started.')).toBeTruthy();
  expect(post.mock.calls[0]?.[0]).toContain('/start');
});

it('surfaces a typed 409 when an invalid transition is attempted', async () => {
  signIn();
  serveReads();
  post.mockResolvedValue(fail(409, 'INVALID_MEETING_STATE'));

  renderScreenWithParams(MeetingDetailScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Start meeting' }));

  await waitFor(() =>
    expect(screen.getByText(/INVALID_MEETING_STATE/)).toBeTruthy(),
  );
});

it('cancels a meeting only after explicit confirmation', async () => {
  signIn();
  serveReads();
  post.mockResolvedValue(ok({ meeting: meeting({ status: 'CANCELLED' }) }));

  renderScreenWithParams(MeetingDetailScreen, { meetingId: 'm1' });

  // The first press only reveals the confirm step — no write yet.
  fireEvent.press(await screen.findByRole('button', { name: 'Cancel meeting' }));
  expect(post).not.toHaveBeenCalled();

  fireEvent.press(
    screen.getByRole('button', { name: 'Yes, cancel this meeting' }),
  );

  expect(
    await screen.findByText('Meeting cancelled — its links no longer work.'),
  ).toBeTruthy();
  expect(post.mock.calls[0]?.[0]).toContain('/cancel');
});

it('navigates to the host waiting-room console', async () => {
  signIn();
  serveReads();

  renderScreenWithParams(MeetingDetailScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Open waiting room' }));

  expect(mockNavigate).toHaveBeenCalledWith('LobbyConsole', { meetingId: 'm1' });
});
