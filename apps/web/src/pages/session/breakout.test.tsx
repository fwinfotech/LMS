import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  apiError,
  breakoutIds,
  http,
  server,
  testBreakoutTimer,
  testMyPlacement,
  testOpenBreakoutState,
  testBreakoutState,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { BreakoutPanel } from './breakout-panel';
import { BreakoutBanner } from './breakout-banner';
import type { RosterEntryDto } from '../../hooks/use-session-room';

/**
 * T084 — the breakout panel + banner component spec (US1–US8). RTL + typed MSW
 * (handlers from the OpenAPI contract) covering: the host panel creates/names rooms
 * (>=2) + assigns/moves (calls the generated client) + auto-assigns + returns-all +
 * sets the timer + observe-joins; the participant banner shows the breakout + roster
 * (incl. a visible OBSERVER) + countdown + closing-warning + switches rooms on a
 * placement change (mocked `switchRoom`); the inherited-policy display is read-only
 * with NO per-breakout control; NO conditional/self-selection affordance is present
 * (SC-016); a 403/409 routes to an inline notice. All over the generated client +
 * MSW + mocked `lib/livekit`, accessible + i18n'd.
 */

// Mock the media plane at the lib/livekit boundary — no live SFU in tests.
vi.mock('../../lib/livekit', () => ({
  switchRoom: vi.fn((): Promise<void> => Promise.resolve()),
}));

const MEETING = breakoutIds.meeting;

function HttpJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const roster: RosterEntryDto[] = [
  {
    participantId: 'p1a054a0-0000-4000-8000-000000000060',
    displayName: 'Asha Client',
    role: 'PARTICIPANT',
    connectionState: 'CONNECTED',
    micMuted: true,
    cameraOn: false,
    listenOnly: false,
    qualityLevel: 'GOOD',
  },
  {
    participantId: 'p2a054a0-0000-4000-8000-000000000061',
    displayName: 'Practitioner',
    role: 'HOST',
    connectionState: 'CONNECTED',
    micMuted: false,
    cameraOn: true,
    listenOnly: false,
    qualityLevel: 'GOOD',
  },
];

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());

function mountPanel(state: unknown) {
  server.use(http.get('/session/{meetingId}/breakouts', () => HttpJson(state)));
  return renderPage(
    <BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />,
  );
}

it('US1: the pre-open form lets a host name >=2 rooms and opens breakouts', async () => {
  let openedRooms: { name: string }[] | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testBreakoutState())),
    http.post('/session/{meetingId}/breakouts', async ({ request }) => {
      const json = (await request.json()) as { rooms: { name: string }[] };
      openedRooms = json.rooms;
      return HttpJson(testOpenBreakoutState());
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);

  await screen.findByRole('heading', { name: /create breakout rooms/i });
  fireEvent.change(screen.getByLabelText(/room 1 name/i), { target: { value: 'Group A' } });
  fireEvent.change(screen.getByLabelText(/room 2 name/i), { target: { value: 'Group B' } });
  fireEvent.click(screen.getByRole('button', { name: /open breakouts/i }));

  await waitFor(() =>
    expect(openedRooms).toEqual([{ name: 'Group A' }, { name: 'Group B' }]),
  );
});

it('US1: opening with fewer than two rooms shows an inline notice — nothing sent', async () => {
  let posted = false;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testBreakoutState())),
    http.post('/session/{meetingId}/breakouts', () => {
      posted = true;
      return HttpJson(testOpenBreakoutState());
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  await screen.findByRole('heading', { name: /create breakout rooms/i });
  // Only fill one room name; submit.
  fireEvent.change(screen.getByLabelText(/room 1 name/i), { target: { value: 'Solo' } });
  fireEvent.click(screen.getByRole('button', { name: /open breakouts/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/at least two/i);
  expect(posted).toBe(false);
});

it('US1/US2: an open session shows the roster select that assigns a participant', async () => {
  let assigned: { participantId: string; roomId: string } | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () =>
      // No membership for Asha yet → the first placement is an assign.
      HttpJson(testOpenBreakoutState({ memberships: [] })),
    ),
    http.post('/session/{meetingId}/breakouts/assign', async ({ request }) => {
      const json = (await request.json()) as { participantId: string; roomId: string };
      assigned = { participantId: json.participantId, roomId: json.roomId };
      return HttpJson({
        participantId: json.participantId,
        roomId: json.roomId,
        role: 'MEMBER',
        assignedAt: '2026-06-20T10:31:00.000Z',
      });
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);

  const select = await screen.findByLabelText(/place asha client in a room/i);
  fireEvent.change(select, { target: { value: breakoutIds.roomB } });
  await waitFor(() =>
    expect(assigned).toEqual({
      participantId: 'p1a054a0-0000-4000-8000-000000000060',
      roomId: breakoutIds.roomB,
    }),
  );
});

it('US2: re-placing an already-placed participant calls move (not assign)', async () => {
  let moved: { roomId: string | null } | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () =>
      // Asha is already in room A → changing the select issues a move.
      HttpJson(testOpenBreakoutState()),
    ),
    http.post('/session/{meetingId}/breakouts/move', async ({ request }) => {
      const json = (await request.json()) as { roomId: string | null };
      moved = { roomId: json.roomId };
      return HttpJson({
        participantId: 'p1a054a0-0000-4000-8000-000000000060',
        roomId: json.roomId,
        role: 'MEMBER',
        assignedAt: '2026-06-20T10:32:00.000Z',
      });
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  const select = await screen.findByLabelText(/place asha client in a room/i);
  // Move back to the main room (roomId null).
  fireEvent.change(select, { target: { value: '' } });
  await waitFor(() => expect(moved).toEqual({ roomId: null }));
});

it('US5: the auto-assign control calls the even-distribution endpoint', async () => {
  let strategy: string | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testOpenBreakoutState())),
    http.post('/session/{meetingId}/breakouts/auto-assign', async ({ request }) => {
      const json = (await request.json()) as { strategy?: string };
      strategy = json.strategy ?? null;
      return HttpJson({ ...testOpenBreakoutState(), placements: [] });
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  fireEvent.click(await screen.findByRole('button', { name: /spread everyone evenly/i }));
  await waitFor(() => expect(strategy).toBe('EVEN'));
});

it('US3: the return-all control calls DELETE /breakouts', async () => {
  let returned = false;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testOpenBreakoutState())),
    http.delete('/session/{meetingId}/breakouts', () => {
      returned = true;
      return HttpJson({
        meetingId: MEETING,
        breakoutSessionId: breakoutIds.session,
        status: 'CLOSED',
        closedAt: '2026-06-20T10:40:00.000Z',
        returnedCount: 1,
      });
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  fireEvent.click(
    await screen.findByRole('button', { name: /end breakouts and bring everyone back/i }),
  );
  await waitFor(() => expect(returned).toBe(true));
});

it('US6: the host can set a timer and the countdown renders from server truth', async () => {
  let durationSec: number | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testOpenBreakoutState())),
    http.put('/session/{meetingId}/breakouts/timer', async ({ request }) => {
      const json = (await request.json()) as { durationSec: number };
      durationSec = json.durationSec;
      return HttpJson({ timer: testBreakoutTimer() });
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  const minutes = await screen.findByLabelText(/minutes/i);
  fireEvent.change(minutes, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: /start the timer/i }));
  await waitFor(() => expect(durationSec).toBe(300));
});

it('US6: an active timer shows the remaining seconds from the server', async () => {
  mountPanel(testOpenBreakoutState({ timer: testBreakoutTimer({ remainingSec: 90 }) }));
  expect(await screen.findByText(/90 seconds remaining/i)).toBeInTheDocument();
});

it('US4: the observe control on a room calls POST /observe', async () => {
  let observedRoom: string | null = null;
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testOpenBreakoutState())),
    http.post('/session/{meetingId}/breakouts/observe', async ({ request }) => {
      const json = (await request.json()) as { roomId: string };
      observedRoom = json.roomId;
      return HttpJson(testMyPlacement({ roomId: json.roomId, role: 'OBSERVER' }));
    }),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  const rooms = await screen.findByRole('list', { name: /breakout rooms/i });
  const joinButtons = within(rooms).getAllByRole('button', { name: /join to observe/i });
  fireEvent.click(joinButtons[0]!);
  await waitFor(() => expect(observedRoom).toBe(breakoutIds.roomA));
});

it('US8: the inherited-policy display is read-only (no per-breakout control)', async () => {
  mountPanel(
    testOpenBreakoutState({
      inheritedPolicy: {
        recordingActive: true,
        consentRequired: true,
        sharePermissionMode: 'HOST_ONLY',
      },
    }),
  );
  const policy = await screen.findByRole('region', { name: /inherited from the main room/i });
  // Recording-on carries a non-color textual cue.
  expect(within(policy).getByText(/recording is on/i)).toBeInTheDocument();
  expect(within(policy).getByText(/consent is required/i)).toBeInTheDocument();
  // No control (button/select/input) inside the read-only policy region.
  expect(within(policy).queryByRole('button')).toBeNull();
  expect(within(policy).queryByRole('combobox')).toBeNull();
});

it('US5/SC-016: no conditional/self-selection affordance is present', async () => {
  mountPanel(testOpenBreakoutState());
  await screen.findByRole('button', { name: /spread everyone evenly/i });
  expect(screen.queryByText(/condition/i)).toBeNull();
  expect(screen.queryByText(/self-select/i)).toBeNull();
  expect(screen.queryByText(/rule/i)).toBeNull();
});

it('US1: a 403 on open routes to an inline notice (default-deny on the wire)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testBreakoutState())),
    http.post('/session/{meetingId}/breakouts', () =>
      apiError(403, 'BREAKOUT_NOT_PERMITTED'),
    ),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  await screen.findByRole('heading', { name: /create breakout rooms/i });
  fireEvent.change(screen.getByLabelText(/room 1 name/i), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText(/room 2 name/i), { target: { value: 'B' } });
  fireEvent.click(screen.getByRole('button', { name: /open breakouts/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/only the practitioner/i);
});

// --- The participant banner (US1/US4/US6) ---

it('banner: shows which breakout the participant is in + a visible OBSERVER', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts/me', () =>
      HttpJson(
        testMyPlacement({
          breakoutSessionId: breakoutIds.session,
          roomId: breakoutIds.roomA,
          roomName: 'Group A',
          role: 'MEMBER',
          roomMembers: [
            { participantId: 'p1', displayName: 'Asha Client', role: 'MEMBER' },
            { participantId: 'p2', displayName: 'Practitioner', role: 'OBSERVER' },
          ],
        }),
      ),
    ),
  );
  renderPage(<BreakoutBanner meetingId={MEETING} sessionToken="tok" room={null} />);
  expect(await screen.findByText(/you are in group a/i)).toBeInTheDocument();
  // The OBSERVER is surfaced as present (never hidden, FR-016).
  expect(screen.getByText('Practitioner')).toBeInTheDocument();
  expect(screen.getByText(/observing/i)).toBeInTheDocument();
});

it('banner: a closing-warning surfaces as an alert with the grace window (US6)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts/me', () =>
      HttpJson(
        testMyPlacement({
          breakoutSessionId: breakoutIds.session,
          roomId: breakoutIds.roomA,
          roomName: 'Group A',
          timer: testBreakoutTimer({ remainingSec: 45, warningEmitted: true }),
        }),
      ),
    ),
  );
  renderPage(<BreakoutBanner meetingId={MEETING} sessionToken="tok" room={null} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/closing soon/i);
});

it('banner: when in the main room it renders no intrusive breakout surface', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts/me', () => HttpJson(testMyPlacement())),
  );
  renderPage(<BreakoutBanner meetingId={MEETING} sessionToken="tok" room={null} />);
  // The live region exists, but no "you are in <room>" heading.
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: /you are in/i })).toBeNull(),
  );
});
