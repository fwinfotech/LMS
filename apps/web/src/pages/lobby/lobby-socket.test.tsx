import { screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  http,
  server,
  testAccount,
  testArrivalView,
  testRoomState,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { LobbyHostConsolePage } from './host-console';

/**
 * T094 — lobby socket-hook behaviour via a controllable fixture (no live
 * socket, Article XX). A simulated delta fires the registered listeners, which
 * invalidate the TanStack Query cache so the console refetches and a new
 * arrival appears without a manual reload (SC-002). Disabling the socket leaves
 * the REST poll as the fallback (FR-021).
 */

type Listener = (...args: unknown[]) => void;

interface FakeSocket {
  on: (event: string, cb: Listener) => void;
  emit: (event: string, ...args: unknown[]) => void;
  removeAllListeners: () => void;
  disconnect: () => void;
  fire: (event: string) => void;
}

let fakeSocket: FakeSocket;

function makeFakeSocket(): FakeSocket {
  const handlers = new Map<string, Listener>();
  return {
    on: (event, cb) => {
      handlers.set(event, cb);
    },
    emit: () => undefined,
    removeAllListeners: () => handlers.clear(),
    disconnect: () => undefined,
    fire: (event) => {
      const cb = handlers.get(event);
      if (cb !== undefined) cb();
    },
  };
}

vi.mock('socket.io-client', () => ({
  io: () => fakeSocket,
}));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const CONSOLE_ROUTE = `/meetings/${MEETING_ID}/lobby`;
const CONSOLE_PATH = '/meetings/:meetingId/lobby';

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

it('refetches the queue when a socket delta fires (SC-002)', async () => {
  fakeSocket = makeFakeSocket();
  signIn();
  let arrived = false;
  server.use(
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
      ({ response }) =>
        response(200).json({
          items: arrived
            ? [testArrivalView({ id: 'arr-1', claimedDisplayName: 'Late Arrival' })]
            : [],
          room: testRoomState({ waitingCount: arrived ? 1 : 0 }),
        }),
    ),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  // Initially empty.
  expect(
    await screen.findByText('No one is waiting right now.'),
  ).toBeInTheDocument();

  // A committed mutation elsewhere broadcasts a delta → cache invalidates →
  // the refetch now returns the new arrival.
  arrived = true;
  fakeSocket.fire('lobby:arrival_waiting');

  await waitFor(() =>
    expect(screen.getByText('Late Arrival')).toBeInTheDocument(),
  );
});
