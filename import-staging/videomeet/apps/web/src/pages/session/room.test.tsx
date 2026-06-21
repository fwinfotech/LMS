import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  apiError,
  http,
  server,
  testMediaToken,
  testRosterEntry,
  testRoomMode,
  testSessionRoom,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { storeGuestToken, clearStoredGuestToken } from '../../hooks/use-guest';

/**
 * T034/T046/T054/T062 — the live-room spec (US1/US2/US3/US4/US5). Via typed MSW +
 * a mocked livekit-client/socket boundary (no live media/socket): the room mints
 * a token, confirms connect, renders the roster from the control plane, shows the
 * "media plane unavailable" notice when serverUrl is null, self-control toggles
 * call PATCH /self, the host mode picker calls POST /mode, a non-host hides it,
 * and a 403 NOT_ADMITTED routes back to the lobby.
 */

// Mock the media-room hook so no real livekit-client connection is attempted.
const mediaState = {
  room: null,
  lifecycle: 'unavailable' as const,
  quality: 'GOOD' as const,
  activeSpeaker: null as string | null,
  audioFirst: false,
  noiseSuppressionAvailable: false,
  applyNoiseSuppression: vi.fn(async () => false),
  leave: vi.fn(),
};
vi.mock('../../hooks/use-livekit-room', () => ({
  useLiveKitRoom: () => mediaState,
}));

// The realtime socket is a push-only hint; tests stay on MSW + the REST plane.
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: () => undefined,
    emit: () => undefined,
    removeAllListeners: () => undefined,
    disconnect: () => undefined,
    connected: false,
  }),
}));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearStoredGuestToken();
  localStorage.clear();
});
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';

function mintHandler(token = testMediaToken()) {
  return http.post('/session/media-token', ({ response }) => response(201).json(token));
}
function connectHandler(entry = testRosterEntry()) {
  return http.post('/session/{meetingId}/connect', ({ response }) =>
    response(200).json(entry),
  );
}
function roomHandler(room = testSessionRoom()) {
  return http.get('/session/{meetingId}/room', ({ response }) => response(200).json(room));
}

// Feature 012: the room does a required-consent pre-check before minting. These
// tests exercise the non-consent room paths, so default to "nothing required"
// (the server gate is the authoritative backstop, covered by the consent specs).
function consentRequiredHandler() {
  return http.get('/session/{meetingId}/consent/required', ({ response }) =>
    response(200).json({ meetingId: MEETING_ID, items: [], allSatisfied: true }),
  );
}

async function loadRoom() {
  const { SessionRoomPage } = await import('./room');
  // Register the default consent pre-check handler (appended after any per-test
  // handlers; per-test handlers for the same route still take precedence).
  server.use(consentRequiredHandler());
  return renderPage(<SessionRoomPage />, {
    route: `/session/${MEETING_ID}`,
    path: '/session/:meetingId',
  });
}

it('US1: mints a token, confirms connect, and renders the roster from the control plane', async () => {
  storeGuestToken('guest-session-token');
  server.use(mintHandler(), connectHandler(), roomHandler());
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());
  // serverUrl null → the "media plane unavailable" notice is shown.
  expect(screen.getByText(/media plane is unavailable/i)).toBeInTheDocument();
});

it('US2: the mute toggle calls PATCH /session/:meetingId/self', async () => {
  storeGuestToken('guest-session-token');
  let patched = false;
  server.use(
    mintHandler(),
    connectHandler(),
    roomHandler(),
    http.patch('/session/{meetingId}/self', ({ response }) => {
      patched = true;
      return response(200).json(testRosterEntry({ micMuted: false }));
    }),
  );
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: /unmute microphone/i }));
  await waitFor(() => expect(patched).toBe(true));
});

it('US2: a remote participant muted/camera-off renders with a non-color cue', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    mintHandler(),
    connectHandler(),
    roomHandler(
      testSessionRoom({
        roster: [
          testRosterEntry({ displayName: 'Remote', micMuted: true, cameraOn: false }),
        ],
      }),
    ),
  );
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Remote')).toBeInTheDocument());
  // Non-color textual cues for mute + camera-off.
  expect(screen.getAllByText(/Muted/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Camera off/).length).toBeGreaterThan(0);
});

it('US4: a HOST sees the mode picker and it calls POST /session/:meetingId/mode', async () => {
  storeGuestToken('host-session-token');
  let modeSet = false;
  server.use(
    mintHandler(testMediaToken({ participantRole: 'HOST' })),
    connectHandler(testRosterEntry({ role: 'HOST' })),
    roomHandler(testSessionRoom({ selfRole: 'HOST' })),
    http.post('/session/{meetingId}/mode', ({ response }) => {
      modeSet = true;
      return response(200).json(testRoomMode());
    }),
  );
  await loadRoom();
  const picker = await screen.findByLabelText('Set the room mode');
  fireEvent.change(picker, { target: { value: 'CLASS' } });
  await waitFor(() => expect(modeSet).toBe(true));
});

it('US4: a non-host does NOT see the mode picker (server still authorizes)', async () => {
  storeGuestToken('guest-session-token');
  server.use(mintHandler(), connectHandler(), roomHandler(testSessionRoom({ selfRole: 'PARTICIPANT' })));
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());
  expect(screen.queryByLabelText('Set the room mode')).not.toBeInTheDocument();
});

it('US5: the per-viewer layout toggle switches grid ↔ active-speaker (no control-plane write)', async () => {
  storeGuestToken('guest-session-token');
  server.use(mintHandler(), connectHandler(), roomHandler());
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());
  const speakerBtn = screen.getByRole('button', { name: /active-speaker view/i });
  fireEvent.click(speakerBtn);
  expect(speakerBtn).toHaveAttribute('aria-pressed', 'true');
  // Persisted per-viewer.
  expect(localStorage.getItem('videomeet.session-layout')).toBe('speaker');
});

it('errors.md: a 403 NOT_ADMITTED routes back to the lobby waiting view', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    http.post('/session/media-token', ({ response }) =>
      response.untyped(apiError(403, 'NOT_ADMITTED')),
    ),
  );
  await loadRoom();
  await waitFor(() =>
    expect(screen.getByText(/not been admitted/i)).toBeInTheDocument(),
  );
});

it('quality indicator renders with a non-color textual cue (FR-013)', async () => {
  storeGuestToken('guest-session-token');
  server.use(mintHandler(), connectHandler(), roomHandler());
  await loadRoom();
  await waitFor(() =>
    expect(screen.getByText(/Connection quality: Good connection/i)).toBeInTheDocument(),
  );
});
