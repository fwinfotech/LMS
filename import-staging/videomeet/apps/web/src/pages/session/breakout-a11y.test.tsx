import { screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  breakoutIds,
  http,
  server,
  testBreakoutTimer,
  testMyPlacement,
  testOpenBreakoutState,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { BreakoutPanel } from './breakout-panel';
import { BreakoutBanner } from './breakout-banner';
import type { RosterEntryDto } from '../../hooks/use-session-room';

/**
 * T083 — the breakout accessibility spec (SC-015, FR-026). RTL + typed MSW +
 * mocked `lib/livekit`: every breakout control is keyboard-operable (a button/
 * input/select with an accessible name); room transitions (moved-to-room,
 * closing-warning/grace, returning-to-main) are announced to assistive technology
 * via an ARIA live region; focus is managed across a room switch so a screen-reader
 * user is not lost when re-credentialed; nothing relies on color alone (the
 * recording posture carries a non-color textual cue); en+hi strings resolve (no
 * hardcoded literals).
 */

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
];

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());

it('every host breakout control is keyboard-operable (has an accessible name)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts', () =>
      HttpJson(testOpenBreakoutState({ timer: null })),
    ),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);

  // The roster placement select, auto-assign, observe, return-all, and the timer
  // input/button are all reachable by an accessible name (keyboard + AT operable).
  expect(await screen.findByLabelText(/place asha client in a room/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /spread everyone evenly/i })).toBeEnabled();
  expect(
    screen.getAllByRole('button', { name: /join to observe/i }).length,
  ).toBeGreaterThan(0);
  expect(
    screen.getByRole('button', { name: /end breakouts and bring everyone back/i }),
  ).toBeEnabled();
  expect(screen.getByLabelText(/minutes/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /start the timer/i })).toBeEnabled();
});

it('the recording posture carries a non-color textual cue (not color alone)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts', () =>
      HttpJson(
        testOpenBreakoutState({
          inheritedPolicy: {
            recordingActive: true,
            consentRequired: false,
            sharePermissionMode: 'HOST_ONLY',
          },
        }),
      ),
    ),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  const policy = await screen.findByRole('region', { name: /inherited from the main room/i });
  // The cue is text, not just a colored dot.
  expect(within(policy).getByText(/recording is on/i)).toBeInTheDocument();
});

it('a room transition is announced via an ARIA live region and moves focus (FR-026)', async () => {
  // The placement starts in the main room, then refetches into Group A — the banner
  // must switch the media room, announce the move, and move focus to the heading.
  let inBreakout = false;
  server.use(
    http.get('/session/{meetingId}/breakouts/me', () =>
      HttpJson(
        inBreakout
          ? testMyPlacement({
              breakoutSessionId: breakoutIds.session,
              roomId: breakoutIds.roomA,
              roomName: 'Group A',
              mediaToken: 'brk.token',
              serverUrl: null,
            })
          : testMyPlacement(),
      ),
    ),
  );
  renderPage(
    <BreakoutBanner meetingId={MEETING} sessionToken="tok" room={null} enabled />,
  );

  // First load: main room, no announcement yet.
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: /you are in/i })).toBeNull(),
  );

  // The host moves the participant; the next poll returns the breakout placement.
  inBreakout = true;
  const heading = await screen.findByRole('heading', { name: /you are in group a/i }, { timeout: 7000 });

  // The live region announced the move (assertive, so AT reads it promptly).
  const region = screen.getByTestId('breakout-live-region');
  expect(region).toHaveTextContent(/you have been moved to group a/i);
  // Focus moved to the new-context heading (the screen-reader user is not stranded).
  expect(heading).toHaveFocus();
}, 10000);

it('a closing-warning is announced assertively to assistive technology (US6)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts/me', () =>
      HttpJson(
        testMyPlacement({
          breakoutSessionId: breakoutIds.session,
          roomId: breakoutIds.roomA,
          roomName: 'Group A',
          timer: testBreakoutTimer({ remainingSec: 30, warningEmitted: true }),
        }),
      ),
    ),
  );
  renderPage(<BreakoutBanner meetingId={MEETING} sessionToken="tok" room={null} />);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/closing soon/i);
});

it('breakout strings resolve from i18n (no hardcoded literals leak a key)', async () => {
  server.use(
    http.get('/session/{meetingId}/breakouts', () => HttpJson(testOpenBreakoutState())),
  );
  renderPage(<BreakoutPanel meetingId={MEETING} sessionToken="host-tok" roster={roster} />);
  // A resolved translation, not a raw key like "session.breakout.title".
  const heading = await screen.findByRole('heading', { name: /breakout rooms/i });
  expect(heading.textContent).not.toMatch(/session\.breakout/);
});
