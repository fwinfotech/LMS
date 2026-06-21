import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testArrivalSelf,
  testArrivalView,
  testRoomState,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import {
  clearStoredGuestToken,
  storeGuestToken,
} from '../../hooks/use-guest';
import { LobbyHostConsolePage } from './host-console';
import { WaitingPage } from './waiting';

// The realtime socket is a push-only hint; component tests stay on MSW + the
// REST plane (no live socket — T093/T094). Stub the client so the hook is inert.
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: () => undefined,
    emit: () => undefined,
    removeAllListeners: () => undefined,
    disconnect: () => undefined,
  }),
}));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  clearStoredGuestToken();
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

function queueHandler(
  items: ReturnType<typeof testArrivalView>[],
  room = testRoomState(),
) {
  return http.get(
    '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
    ({ response }) => response(200).json({ items, room }),
  );
}

// ── Host console (US1) ───────────────────────────────────────────────────────

it('renders the FIFO waiting queue with name, reason, and wait time (US1-AS2)', async () => {
  signIn();
  server.use(
    queueHandler([
      testArrivalView({
        id: 'arr-1',
        claimedDisplayName: 'Asha Client',
        reasonForVisit: 'Follow-up',
        waitingMs: 180000,
      }),
      testArrivalView({ id: 'arr-2', claimedDisplayName: 'Ben Client' }),
    ]),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  expect(await screen.findByText('Asha Client')).toBeInTheDocument();
  expect(screen.getByText('Ben Client')).toBeInTheDocument();
  expect(screen.getByText('Reason for visit: Follow-up')).toBeInTheDocument();
  expect(screen.getByText('Waiting 3 min')).toBeInTheDocument();
  // FIFO: first row is position #1.
  const rows = screen.getAllByRole('listitem');
  expect(rows[0]).toHaveTextContent('Asha Client');
});

it('admits a waiting arrival, removing the row (US1-AS3)', async () => {
  signIn();
  let admitted = false;
  server.use(
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
      ({ response }) =>
        response(200).json({
          items: admitted
            ? []
            : [testArrivalView({ id: 'arr-1', claimedDisplayName: 'Asha Client' })],
          room: testRoomState({ waitingCount: admitted ? 0 : 1 }),
        }),
    ),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/admit',
      ({ response }) => {
        admitted = true;
        return response(200).json({
          arrival: testArrivalView({ id: 'arr-1', state: 'ADMITTED' }),
        });
      },
    ),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  fireEvent.click(await screen.findByRole('button', { name: 'Admit' }));

  expect(
    await screen.findByText('No one is waiting right now.'),
  ).toBeInTheDocument();
});

it('denies a waiting arrival and shows the typed NOT_WAITING 409 (US1-AS4)', async () => {
  signIn();
  server.use(
    queueHandler([testArrivalView({ id: 'arr-1' })]),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/deny',
      ({ response }) => response.untyped(apiError(409, 'NOT_WAITING')),
    ),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  fireEvent.click(await screen.findByRole('button', { name: 'Deny' }));

  expect(
    await screen.findByText('This person is no longer waiting.'),
  ).toBeInTheDocument();
});

// ── Invite-status badge (US6) ────────────────────────────────────────────────

it('shows an invite-status badge for each arrival (US6-AS1/AS2)', async () => {
  signIn();
  server.use(
    queueHandler([
      testArrivalView({ id: 'arr-1', inviteStatus: 'INVITED' }),
      testArrivalView({
        id: 'arr-2',
        claimedDisplayName: 'Ben Client',
        inviteStatus: 'UNKNOWN',
      }),
    ]),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  expect(await screen.findByText('Invited')).toBeInTheDocument();
  expect(screen.getByText('Unknown link-holder')).toBeInTheDocument();
});

// ── Auto vs manual labelling (US3-AS6) ───────────────────────────────────────

it('labels auto-admitted vs manually-admitted decided arrivals (US3-AS6)', async () => {
  signIn();
  server.use(
    queueHandler([
      testArrivalView({
        id: 'arr-1',
        claimedDisplayName: 'Auto Staff',
        state: 'ADMITTED',
        decision: {
          kind: 'AUTO_RULE',
          actorType: 'SYSTEM',
          decidedByAccountId: null,
          matchedRuleId: 'rule-1',
          readmission: false,
        },
      }),
      testArrivalView({
        id: 'arr-2',
        claimedDisplayName: 'Manual Client',
        state: 'ADMITTED',
        decision: {
          kind: 'MANUAL_HOST',
          actorType: 'MEMBER',
          decidedByAccountId: testAccount().id,
          matchedRuleId: null,
          readmission: false,
        },
      }),
    ]),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  expect(await screen.findByText('Auto-admitted')).toBeInTheDocument();
  expect(screen.getByText('Admitted by practitioner')).toBeInTheDocument();
});

// ── Room lock (US2) ──────────────────────────────────────────────────────────

it('disables the lock control until a host is present, then enables it (US2-AS6)', async () => {
  signIn();
  server.use(queueHandler([], testRoomState({ hostPresent: false })));

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  const lockButton = await screen.findByRole('button', {
    name: 'Lock the room',
  });
  expect(lockButton).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'I have joined the session' }),
  ).toBeInTheDocument();
});

it('shows the locked banner when the room is locked (US2-AS3)', async () => {
  signIn();
  server.use(queueHandler([], testRoomState({ locked: true })));

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  expect(
    await screen.findByText('The room is locked — new arrivals are refused.'),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Unlock the room' }),
  ).toBeInTheDocument();
});

// ── Assistant projection + flags + host override (US4) ───────────────────────

it('hides the intake summary for an assistant and surfaces flags (US4-AS3/AS5)', async () => {
  signIn('ASSISTANT');
  server.use(
    queueHandler([
      testArrivalView({
        id: 'arr-1',
        intakeSummaryRedacted: true,
        flags: [
          {
            id: 'flag-1',
            arrivalId: 'arr-1',
            note: 'Says they have the wrong time',
            createdByAccountId: testAccount().id,
            createdByActorType: 'MEMBER',
            createdAt: '2026-06-20T10:31:00.000Z',
          },
        ],
      }),
    ]),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  expect(
    await screen.findByText('Intake summary is restricted to the practitioner.'),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Intake summary:/)).not.toBeInTheDocument();
  expect(screen.getByText('Says they have the wrong time')).toBeInTheDocument();
  // The assistant gets a flag affordance.
  expect(
    screen.getByRole('button', { name: 'Add note' }),
  ).toBeInTheDocument();
});

it('lets a host override an assistant decision (US4-AS4)', async () => {
  signIn('HOST');
  let overrode = false;
  server.use(
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
      ({ response }) =>
        response(200).json({
          items: [
            testArrivalView({
              id: 'arr-1',
              claimedDisplayName: 'Asha Client',
              state: overrode ? 'ADMITTED' : 'DENIED',
              decision: {
                kind: overrode ? 'MANUAL_HOST' : 'MANUAL_ASSISTANT',
                actorType: 'MEMBER',
                decidedByAccountId: testAccount().id,
                matchedRuleId: null,
                readmission: false,
              },
            }),
          ],
          room: testRoomState(),
        }),
    ),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/override',
      ({ response }) => {
        overrode = true;
        return response(200).json({
          arrival: testArrivalView({ id: 'arr-1', state: 'ADMITTED' }),
        });
      },
    ),
  );

  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });

  // The assistant-decided row shows the override affordance.
  fireEvent.click(
    await screen.findByRole('button', { name: 'Override: admit' }),
  );

  await waitFor(() =>
    expect(screen.getByText('Admitted by practitioner')).toBeInTheDocument(),
  );
});

// ── Participant waiting view (US1/US2/US5) ───────────────────────────────────

it('shows the participant waiting position from the begin response (US1-AS1)', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({
        arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 2 }),
      }),
    ),
    // The poll mirrors the begin state while the person keeps waiting.
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({
        arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 2 }),
      }),
    ),
  );

  renderPage(<WaitingPage />, { route: '/lobby/waiting' });

  expect(
    await screen.findByText(
      'You are number 2 in line. Please wait to be admitted.',
    ),
  ).toBeInTheDocument();
});

it('flips the waiting view to admitted when the poll reports a decision (US1-AS1 / FR-002)', async () => {
  storeGuestToken('guest-token');
  // begin holds them WAITING; the next poll reports the host's admit decision —
  // the authoritative status flips without a reload.
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({
        arrival: testArrivalSelf({ state: 'WAITING', positionInQueue: 1 }),
      }),
    ),
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({
        arrival: testArrivalSelf({
          state: 'ADMITTED',
          positionInQueue: null,
          admittedAt: '2026-06-20T10:32:00.000Z',
          mediaHandoff: {
            meetingId: MEETING_ID,
            occurrenceId: null,
            admittedAt: '2026-06-20T10:32:00.000Z',
          },
        }),
      }),
    ),
  );

  renderPage(<WaitingPage />, { route: '/lobby/waiting' });

  // The poll (which wins over the begin response) shows the admitted state.
  expect(
    await screen.findByText('You have been admitted. Connecting you now…'),
  ).toBeInTheDocument();
});

it('renders the locked-room outcome distinctly from not-admitted (US2 / FR-012)', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response.untyped(apiError(409, 'ROOM_LOCKED')),
    ),
  );

  renderPage(<WaitingPage />, { route: '/lobby/waiting' });

  expect(
    await screen.findByText(
      'The room is locked and not accepting new arrivals. Please contact the practitioner.',
    ),
  ).toBeInTheDocument();
});

it('renders the denied state (US1-AS4 participant side)', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({
        arrival: testArrivalSelf({ state: 'WAITING' }),
      }),
    ),
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({
        arrival: testArrivalSelf({ state: 'DENIED', positionInQueue: null }),
      }),
    ),
  );

  renderPage(<WaitingPage />, { route: '/lobby/waiting' });

  expect(
    await screen.findByText(
      'You were not admitted to this session. Please contact the practitioner.',
    ),
  ).toBeInTheDocument();
});

it('renders a distinct reconnected state for a re-admission fast-path (US5-AS1)', async () => {
  storeGuestToken('guest-token');
  server.use(
    http.post('/lobby/arrivals', ({ response }) =>
      response(201).json({
        arrival: testArrivalSelf({
          state: 'ADMITTED',
          readmission: true,
          positionInQueue: null,
          admittedAt: '2026-06-20T10:32:00.000Z',
          mediaHandoff: {
            meetingId: MEETING_ID,
            occurrenceId: null,
            admittedAt: '2026-06-20T10:32:00.000Z',
          },
        }),
      }),
    ),
    http.get('/lobby/arrivals/me', ({ response }) =>
      response(200).json({
        arrival: testArrivalSelf({
          state: 'ADMITTED',
          readmission: true,
          positionInQueue: null,
        }),
      }),
    ),
  );

  renderPage(<WaitingPage />, { route: '/lobby/waiting' });

  expect(
    await screen.findByText('Reconnected — you are back in the session.'),
  ).toBeInTheDocument();
});

it('shows a sign-in gate on the console without a session', async () => {
  renderPage(<LobbyHostConsolePage />, {
    route: CONSOLE_ROUTE,
    path: CONSOLE_PATH,
  });
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});
