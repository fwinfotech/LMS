import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  http,
  server,
  testActiveShare,
  testMediaToken,
  testRosterEntry,
  testSessionRoom,
  testShareState,
  testStartShareResponse,
  testSpotlight,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { storeGuestToken, clearStoredGuestToken } from '../../hooks/use-guest';

/**
 * T064 — the per-viewer content-pin spec (US5, SC-007, FR-021/FR-022/FR-023). A
 * personal pin is CLIENT-ONLY: no API call, no audit, no shared state — it affects
 * only this viewer's component/media state and takes precedence over the room
 * spotlight for that viewer until they unpin, and clears when the pinned content
 * ends. This file covers the room affordance (no `/share` mutation fires on
 * pin/unpin); the media hook's pin precedence + clear-on-end logic is covered by
 * `use-livekit-share.test.ts` (which drives the REAL hook with `lib/livekit`
 * mocked, since this file mocks the whole `use-livekit-room` hook).
 */

// --- Part A: the room pin affordance fires no network request (US5-AS3) ---

const pinTrack = vi.fn();
const clearPin = vi.fn();
let pinnedTrackId: string | null = null;
const mediaState = {
  room: null,
  lifecycle: 'unavailable' as const,
  quality: 'GOOD' as const,
  activeSpeaker: null as string | null,
  audioFirst: false,
  noiseSuppressionAvailable: false,
  applyNoiseSuppression: vi.fn(async () => false),
  publishShare: vi.fn(async () => 'SCREEN' as const),
  unpublishShare: vi.fn(async () => undefined),
  remoteShareTrackId: null as string | null,
  get pinnedTrackId() {
    return pinnedTrackId;
  },
  pinTrack,
  clearPin,
  leave: vi.fn(),
};
vi.mock('../../hooks/use-livekit-room', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-livekit-room')>();
  return { ...actual, useLiveKitRoom: () => mediaState };
});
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
  pinnedTrackId = null;
  vi.clearAllMocks();
});
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';

async function loadRoom() {
  const { SessionRoomPage } = await import('./room');
  return renderPage(<SessionRoomPage />, {
    route: `/session/${MEETING_ID}`,
    path: '/session/:meetingId',
  });
}

it('US5-AS3: pinning the shared content fires NO network request (client-only, no audit)', async () => {
  storeGuestToken('guest-session-token');
  let shareMutated = false;
  server.use(
    http.post('/session/media-token', ({ response }) => response(201).json(testMediaToken())),
    http.post('/session/{meetingId}/connect', ({ response }) =>
      response(200).json(testRosterEntry()),
    ),
    http.get('/session/{meetingId}/room', ({ response }) =>
      response(200).json(testSessionRoom()),
    ),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ activeShare: testActiveShare() })),
    ),
    // Any share mutation would flip this — pin must not call one (there is no
    // pin endpoint; assert nothing fires).
    http.post('/session/{meetingId}/share/start', ({ response }) => {
      shareMutated = true;
      return response(200).json(testStartShareResponse());
    }),
    http.post('/session/{meetingId}/share/spotlight', ({ response }) => {
      shareMutated = true;
      return response(200).json(testSpotlight());
    }),
  );
  await loadRoom();
  const pinBtn = await screen.findByRole('button', { name: /pin the shared screen/i });
  fireEvent.click(pinBtn);
  // The client-only pin handler ran; no /share mutation was issued.
  expect(pinTrack).toHaveBeenCalledWith('shared-content');
  expect(shareMutated).toBe(false);
});

it('US5: the pin control is keyboard-operable and reflects pressed state with a non-color cue', async () => {
  storeGuestToken('guest-session-token');
  pinnedTrackId = 'shared-content';
  server.use(
    http.post('/session/media-token', ({ response }) => response(201).json(testMediaToken())),
    http.post('/session/{meetingId}/connect', ({ response }) =>
      response(200).json(testRosterEntry()),
    ),
    http.get('/session/{meetingId}/room', ({ response }) =>
      response(200).json(testSessionRoom()),
    ),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ activeShare: testActiveShare() })),
    ),
  );
  await loadRoom();
  // When pinned the control offers Unpin and carries aria-pressed (non-color cue).
  const unpinBtn = await screen.findByRole('button', { name: /unpin the shared screen/i });
  expect(unpinBtn).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(unpinBtn);
  expect(clearPin).toHaveBeenCalled();
});
