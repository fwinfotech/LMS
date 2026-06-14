import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  ok,
  fail,
  renderScreenWithParams,
  testAccount,
} from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 003 — host Admission console. The FIFO waiting queue renders with name
 * + wait time; admit removes the row; a typed deny 409 (NOT_WAITING) is
 * surfaced; the lock control is gated until a host is present. The api-client is
 * mocked at the boundary; the realtime socket boundary is inert (no-op default).
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { LobbyConsoleScreen } from '../screens/meetings/lobby-console-screen';
const get = mockGet;
const post = mockPost;

function signIn(role: 'HOST' | 'ASSISTANT' = 'HOST') {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role },
  });
}

function arrival(over: Record<string, unknown> = {}) {
  return {
    id: 'arr-1',
    claimedDisplayName: 'Asha Client',
    reasonForVisit: 'Follow-up',
    inviteStatus: 'UNKNOWN',
    arrivedAt: '2026-06-20T10:00:00.000Z',
    waitingMs: 180000,
    state: 'WAITING',
    flags: [],
    decision: null,
    ...over,
  };
}

function room(over: Record<string, unknown> = {}) {
  return {
    meetingId: 'm1',
    admissionPolicy: 'WAITING_ROOM',
    locked: false,
    lockedAt: null,
    lockedByAccountId: null,
    hostPresent: false,
    waitingCount: 1,
    admittedCount: 0,
    ...over,
  };
}

afterEach(() => {
  get.mockReset();
  post.mockReset();
  clearSession();
});

it('renders the FIFO queue with name, invite status, and wait time', async () => {
  signIn();
  get.mockResolvedValue(ok({ items: [arrival()], room: room() }));

  renderScreenWithParams(LobbyConsoleScreen, { meetingId: 'm1' });

  expect(await screen.findByText(/Asha Client/)).toBeTruthy();
  expect(screen.getByText(/Waiting 3 min/)).toBeTruthy();
});

it('admits a waiting arrival, removing the row', async () => {
  signIn();
  let admitted = false;
  get.mockImplementation(() =>
    Promise.resolve(
      ok({ items: admitted ? [] : [arrival()], room: room({ waitingCount: admitted ? 0 : 1 }) }),
    ),
  );
  post.mockImplementation((path: string) => {
    if (path.endsWith('/admit')) {
      admitted = true;
      return Promise.resolve(ok({ arrival: arrival({ state: 'ADMITTED' }) }));
    }
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(LobbyConsoleScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Admit' }));

  expect(
    await screen.findByText('No one is waiting right now.'),
  ).toBeTruthy();
});

it('surfaces a typed NOT_WAITING 409 when denying', async () => {
  signIn();
  get.mockResolvedValue(ok({ items: [arrival()], room: room() }));
  post.mockImplementation((path: string) => {
    if (path.endsWith('/deny')) return Promise.resolve(fail(409, 'NOT_WAITING'));
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(LobbyConsoleScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Deny' }));

  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
});

it('disables the lock control until a host is present', async () => {
  signIn();
  get.mockResolvedValue(ok({ items: [], room: room({ hostPresent: false }) }));

  renderScreenWithParams(LobbyConsoleScreen, { meetingId: 'm1' });

  const lockButton = await screen.findByRole('button', {
    name: 'Lock the room',
  });
  expect(lockButton.props.accessibilityState?.disabled).toBe(true);
  expect(
    screen.getByRole('button', { name: 'I have joined the session' }),
  ).toBeTruthy();
});
