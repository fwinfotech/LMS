import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  http,
  server,
  testMediaToken,
  testRosterEntry,
  testSessionRoom,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { storeGuestToken, clearStoredGuestToken } from '../../hooks/use-guest';

/**
 * T070 — the US7 background-noise-suppression spec (US7-AS1..AS3 + Edge Case).
 * Via typed MSW + a mocked `use-livekit-room` (the audio-processing boundary;
 * no live media): toggling suppression **on** applies the outgoing-audio filter
 * (the mocked processor is enabled) AND persists the preference via
 * `PATCH /session/:meetingId/self { noiseSuppression:true }`; toggling **off**
 * disables it; the preference round-trips for the session; and when the filter
 * is **unavailable** on the device/environment the participant is informed and
 * audio still functions (entry/audio not blocked). The control is a native,
 * keyboard-operable button with non-color (aria-pressed) state and i18n labels.
 */

// Mutable mocked media-room state — the room reads `noiseSuppressionAvailable`
// and calls `applyNoiseSuppression` (the audio-processing seam) on each toggle.
const mediaState = {
  room: null,
  lifecycle: 'unavailable' as const,
  quality: 'GOOD' as const,
  activeSpeaker: null as string | null,
  audioFirst: false,
  noiseSuppressionAvailable: true,
  // Default adapter: records the requested state and reports it applied.
  applyNoiseSuppression: vi.fn(async (enabled: boolean): Promise<boolean> => {
    mediaState.noiseSuppressionAvailable = true;
    return enabled;
  }),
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
beforeEach(() => {
  mediaState.noiseSuppressionAvailable = true;
  mediaState.applyNoiseSuppression.mockClear();
  mediaState.applyNoiseSuppression.mockImplementation(async (enabled: boolean) => {
    mediaState.noiseSuppressionAvailable = true;
    return enabled;
  });
});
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
  return http.post('/session/{meetingId}/connect', ({ response }) => response(200).json(entry));
}
function roomHandler(room = testSessionRoom()) {
  return http.get('/session/{meetingId}/room', ({ response }) => response(200).json(room));
}

/** Captures the PATCH /self body so we can assert the persisted preference. */
function selfHandler(captured: { body?: { noiseSuppression?: boolean } }) {
  return http.patch('/session/{meetingId}/self', async ({ request, response }) => {
    captured.body = (await request.json()) as { noiseSuppression?: boolean };
    return response(200).json(testRosterEntry());
  });
}

async function loadRoom() {
  const { SessionRoomPage } = await import('./room');
  return renderPage(<SessionRoomPage />, {
    route: `/session/${MEETING_ID}`,
    path: '/session/:meetingId',
  });
}

function noiseButton() {
  // The toggle label flips between enable/disable; match either (i18n).
  return screen.getByRole('button', { name: /noise suppression/i });
}

it('US7-AS1: toggling suppression on applies the outgoing-audio filter and persists the preference', async () => {
  storeGuestToken('guest-session-token');
  const captured: { body?: { noiseSuppression?: boolean } } = {};
  server.use(mintHandler(), connectHandler(), roomHandler(), selfHandler(captured));
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());

  const btn = noiseButton();
  // Starts off (non-color cue).
  expect(btn).toHaveAttribute('aria-pressed', 'false');
  // Native button → keyboard-operable by role.
  expect(btn.tagName).toBe('BUTTON');

  fireEvent.click(btn);

  // The mocked audio processor was enabled (filter applied to outgoing audio).
  expect(mediaState.applyNoiseSuppression).toHaveBeenCalledWith(true);
  // …and the preference was persisted via PATCH /self.
  await waitFor(() => expect(captured.body?.noiseSuppression).toBe(true));
  // State reflected with a non-color cue.
  await waitFor(() => expect(noiseButton()).toHaveAttribute('aria-pressed', 'true'));
});

it('US7-AS2: toggling suppression off disables the filter and persists off', async () => {
  storeGuestToken('guest-session-token');
  const captured: { body?: { noiseSuppression?: boolean } } = {};
  server.use(mintHandler(), connectHandler(), roomHandler(), selfHandler(captured));
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());

  // On, then off.
  fireEvent.click(noiseButton());
  await waitFor(() => expect(noiseButton()).toHaveAttribute('aria-pressed', 'true'));
  expect(mediaState.applyNoiseSuppression).toHaveBeenLastCalledWith(true);

  fireEvent.click(noiseButton());
  // The filter was disabled at the media boundary…
  expect(mediaState.applyNoiseSuppression).toHaveBeenLastCalledWith(false);
  // …and the off preference was persisted.
  await waitFor(() => expect(captured.body?.noiseSuppression).toBe(false));
  await waitFor(() => expect(noiseButton()).toHaveAttribute('aria-pressed', 'false'));
});

it('US7-AS3: the noise-suppression preference is honored for the session (round-trips on /self)', async () => {
  storeGuestToken('guest-session-token');
  const captured: { body?: { noiseSuppression?: boolean } } = {};
  server.use(mintHandler(), connectHandler(), roomHandler(), selfHandler(captured));
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());

  fireEvent.click(noiseButton());
  // The self-state PATCH carries the preference (no separate endpoint) — it
  // rides the existing self path rather than a dedicated noise endpoint.
  await waitFor(() =>
    expect(captured.body).toEqual(expect.objectContaining({ noiseSuppression: true })),
  );
});

it('US7 Edge Case: when suppression is unavailable the participant is informed and audio is not blocked', async () => {
  storeGuestToken('guest-session-token');
  // The device/environment rejects the filter: it does not apply and flips
  // availability to false — audio still works (no entry/audio block).
  mediaState.applyNoiseSuppression.mockImplementation(async () => {
    mediaState.noiseSuppressionAvailable = false;
    return false;
  });
  const captured: { body?: { noiseSuppression?: boolean } } = {};
  server.use(mintHandler(), connectHandler(), roomHandler(), selfHandler(captured));
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());

  // No preemptive notice before the participant tries.
  expect(screen.queryByText(/noise suppression is unavailable/i)).not.toBeInTheDocument();

  fireEvent.click(noiseButton());

  // Informed that suppression is unavailable…
  await waitFor(() =>
    expect(screen.getByText(/noise suppression is unavailable/i)).toBeInTheDocument(),
  );
  // …yet the toggle and the rest of the room (roster/leave) remain operable —
  // audio is not blocked (US7 Edge Case).
  expect(noiseButton()).toBeEnabled();
  expect(screen.getByText('Asha Client')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /leave/i })).toBeInTheDocument();
});
