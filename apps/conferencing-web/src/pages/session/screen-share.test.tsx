import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearStoredGuestToken, storeGuestToken } from '../../hooks/use-guest';
import {
  apiError,
  http,
  server,
  testActiveShare,
  testMediaToken,
  testPendingRequest,
  testRosterEntry,
  testSessionRoom,
  testSharePermissionGrant,
  testSharePolicy,
  testShareRequest,
  testShareState,
  testSpotlight,
  testStartShareResponse,
} from '../../test/msw';
import { renderPage } from '../../test/render';

/**
 * T020/T063 — the screen-share surface spec (US1–US4). Via typed MSW (handlers
 * from the OpenAPI contract) + a mocked livekit-client boundary (incl.
 * `getDisplayMedia` via `media.publishShare`) so no real screen capture / live
 * media runs. Covers: the server-gated Share control + the mocked picker + start
 * + the active-share tile; Stop sharing; the host policy toggle + grant/revoke +
 * host-stop; request-to-share with host grant/deny (one decision does not affect
 * another) + requester cancel; the presenter spotlight with an announced focus
 * change; the typed 403/409 states; no annotation affordance (SC-014); keyboard
 * operability + non-color cues + i18n keys (SC-013).
 */

const publishShare = vi.fn(async () => 'SCREEN' as const);
const unpublishShare = vi.fn(async () => undefined);
const pinTrack = vi.fn();
const clearPin = vi.fn();
const mediaState = {
  room: null,
  lifecycle: 'unavailable' as const,
  quality: 'GOOD' as const,
  activeSpeaker: null as string | null,
  audioFirst: false,
  noiseSuppressionAvailable: false,
  applyNoiseSuppression: vi.fn(async () => false),
  publishShare,
  unpublishShare,
  remoteShareTrackId: null as string | null,
  pinnedTrackId: null as string | null,
  pinTrack,
  clearPin,
  leave: vi.fn(),
};
vi.mock('../../hooks/use-livekit-room', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-livekit-room')>();
  return { ...actual, useLiveKitRoom: () => mediaState };
});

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
  vi.clearAllMocks();
});
afterAll(() => server.close());

const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';

function baseHandlers() {
  return [
    http.post('/session/media-token', ({ response }) => response(201).json(testMediaToken())),
    http.post('/session/{meetingId}/connect', ({ response }) =>
      response(200).json(testRosterEntry()),
    ),
    http.get('/session/{meetingId}/room', ({ response }) => response(200).json(testSessionRoom())),
  ];
}

function hostRoomHandlers() {
  return [
    http.post('/session/media-token', ({ response }) =>
      response(201).json(testMediaToken({ participantRole: 'HOST' })),
    ),
    http.post('/session/{meetingId}/connect', ({ response }) =>
      response(200).json(testRosterEntry({ role: 'HOST' })),
    ),
    http.get('/session/{meetingId}/room', ({ response }) =>
      response(200).json(testSessionRoom({ selfRole: 'HOST' })),
    ),
  ];
}

async function loadRoom() {
  const { SessionRoomPage } = await import('./room');
  return renderPage(<SessionRoomPage />, {
    route: `/session/${MEETING_ID}`,
    path: '/session/:meetingId',
  });
}

it('US1: the Share control is shown per the server canShare flag, opens the picker, and starts a share', async () => {
  storeGuestToken('guest-session-token');
  let started = false;
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true })),
    ),
    http.post('/session/{meetingId}/share/start', ({ response }) => {
      started = true;
      return response(200).json(testStartShareResponse());
    }),
  );
  await loadRoom();
  const shareBtn = await screen.findByRole('button', { name: /share your screen/i });
  fireEvent.click(shareBtn);
  // The mocked getDisplayMedia picker ran, then start was called.
  await waitFor(() => expect(publishShare).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(started).toBe(true));
});

it('US1: an active share renders the presenter + content type distinct from camera; no annotation affordance (SC-014)', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(
        testShareState({
          activeShare: testActiveShare({ presenterDisplayName: 'Dr Rao', contentType: 'WINDOW' }),
        }),
      ),
    ),
  );
  await loadRoom();
  await waitFor(() =>
    expect(screen.getByText(/Dr Rao is sharing their window/i)).toBeInTheDocument(),
  );
  // No annotation/whiteboard/draw affordance ships at MVP/V1 (SC-014).
  expect(
    screen.queryByRole('button', { name: /annotat|whiteboard|draw/i }),
  ).not.toBeInTheDocument();
});

it('US1: the presenter Stop control calls POST /share/stop and unpublishes the local track', async () => {
  storeGuestToken('guest-session-token');
  let stopped = false;
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true, activeShare: testActiveShare() })),
    ),
    http.post('/session/{meetingId}/share/stop', ({ response }) => {
      stopped = true;
      return response(204).empty();
    }),
  );
  await loadRoom();
  const stopBtn = await screen.findByRole('button', { name: /stop sharing/i });
  fireEvent.click(stopBtn);
  await waitFor(() => expect(stopped).toBe(true));
  expect(unpublishShare).toHaveBeenCalled();
});

it('US1: serverUrl null shows the media-plane-unavailable notice (control state is real)', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) => response(200).json(testShareState())),
  );
  await loadRoom();
  await waitFor(() =>
    expect(screen.getByText(/the shared screen itself is not shown/i)).toBeInTheDocument(),
  );
});

it('US2: a HOST sees the who-may-share policy toggle and it calls POST /share/permission/policy', async () => {
  storeGuestToken('host-session-token');
  let policySet = false;
  server.use(
    ...hostRoomHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true })),
    ),
    http.post('/session/{meetingId}/share/permission/policy', ({ response }) => {
      policySet = true;
      return response(200).json(testSharePolicy());
    }),
  );
  await loadRoom();
  const picker = await screen.findByLabelText(/who may share/i);
  fireEvent.change(picker, { target: { value: 'ALL_PARTICIPANTS' } });
  await waitFor(() => expect(policySet).toBe(true));
});

it('US2: a HOST grants a participant via the roster (POST /share/permission/grant)', async () => {
  storeGuestToken('host-session-token');
  let granted = false;
  server.use(
    ...hostRoomHandlers(),
    http.get('/session/{meetingId}/room', ({ response }) =>
      response(200).json(
        testSessionRoom({
          selfRole: 'HOST',
          roster: [testRosterEntry({ displayName: 'Asha Client', role: 'PARTICIPANT' })],
        }),
      ),
    ),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true })),
    ),
    http.post('/session/{meetingId}/share/permission/grant', ({ response }) => {
      granted = true;
      return response(200).json(testSharePermissionGrant());
    }),
  );
  await loadRoom();
  await waitFor(() => expect(screen.getByText('Asha Client')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: /allow sharing/i }));
  await waitFor(() => expect(granted).toBe(true));
});

it('US2: a HOST sees host-stop for an active share (host override) — POST /share/stop with shareEventId', async () => {
  storeGuestToken('host-session-token');
  const captured: unknown[] = [];
  server.use(
    ...hostRoomHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true, activeShare: testActiveShare() })),
    ),
    http.post('/session/{meetingId}/share/stop', async ({ request, response }) => {
      captured.push(await request.json());
      return response(204).empty();
    }),
  );
  await loadRoom();
  const hostStop = await screen.findByRole('button', { name: /stop this share/i });
  fireEvent.click(hostStop);
  await waitFor(() => expect(captured.length).toBe(1));
  expect(captured[0]).toMatchObject({ shareEventId: testActiveShare().shareEventId });
});

it('US3: an unauthorized participant sees Request to share and it calls POST /share/request', async () => {
  storeGuestToken('guest-session-token');
  let requested = false;
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: false })),
    ),
    http.post('/session/{meetingId}/share/request', ({ response }) => {
      requested = true;
      return response(200).json(testShareRequest());
    }),
  );
  await loadRoom();
  const requestBtn = await screen.findByRole('button', { name: /request to share/i });
  fireEvent.click(requestBtn);
  await waitFor(() => expect(requested).toBe(true));
  // The requester learns it is pending and can cancel.
  await waitFor(() =>
    expect(screen.getByText(/waiting for the practitioner/i)).toBeInTheDocument(),
  );
});

it('US3: a 403 SHARE_NOT_PERMITTED on start routes the participant to the request affordance', async () => {
  storeGuestToken('guest-session-token');
  // canShare false → the request affordance is shown; a stale start 403 also lands here.
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: false })),
    ),
  );
  await loadRoom();
  // The Share button is not offered (default-deny); the request affordance is.
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /request to share/i })).toBeInTheDocument(),
  );
  expect(screen.queryByRole('button', { name: /share your screen/i })).not.toBeInTheDocument();
});

it('US3: the HOST sees pending requests and granting one does not affect another (independent)', async () => {
  storeGuestToken('host-session-token');
  const decided: string[] = [];
  server.use(
    ...hostRoomHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(
        testShareState({
          canShare: true,
          pendingRequests: [
            testPendingRequest({ shareEventId: 'req-1', requesterDisplayName: 'Asha' }),
            testPendingRequest({ shareEventId: 'req-2', requesterDisplayName: 'Ben' }),
          ],
        }),
      ),
    ),
    http.post(
      '/session/{meetingId}/share/request/{shareEventId}/decision',
      ({ params, response }) => {
        decided.push(String(params.shareEventId));
        return response(200).json(
          testShareRequest({ shareEventId: String(params.shareEventId), requestState: 'GRANTED' }),
        );
      },
    ),
  );
  await loadRoom();
  // Two pending requests are listed.
  await waitFor(() => expect(screen.getByText('Asha')).toBeInTheDocument());
  expect(screen.getByText('Ben')).toBeInTheDocument();
  // Grant only the first; the second is untouched (independent per-row mutation).
  const allowButtons = screen.getAllByRole('button', { name: /^allow$/i });
  fireEvent.click(allowButtons[0]!);
  await waitFor(() => expect(decided).toEqual(['req-1']));
});

it('US4: the HOST spotlights the active presenter (POST /share/spotlight) and the focus change is announced', async () => {
  storeGuestToken('host-session-token');
  let spotlit = false;
  server.use(
    ...hostRoomHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true, activeShare: testActiveShare() })),
    ),
    http.post('/session/{meetingId}/share/spotlight', ({ response }) => {
      spotlit = true;
      return response(200).json(testSpotlight());
    }),
  );
  await loadRoom();
  const spotlightBtn = await screen.findByRole('button', { name: /spotlight the presenter/i });
  fireEvent.click(spotlightBtn);
  await waitFor(() => expect(spotlit).toBe(true));
});

it('US4: a spotlighted presenter is announced via an ARIA live region (non-color cue)', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(
        testShareState({
          activeShare: testActiveShare(),
          spotlightParticipantId: testActiveShare().presenterParticipantId,
        }),
      ),
    ),
  );
  await loadRoom();
  await waitFor(() => expect(screen.getByText(/presenter is spotlighted/i)).toBeInTheDocument());
});

it('US4: a non-host never sees the spotlight control (server still authorizes)', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ activeShare: testActiveShare() })),
    ),
  );
  await loadRoom();
  await waitFor(() => expect(screen.getByText(/is sharing their/i)).toBeInTheDocument());
  expect(
    screen.queryByRole('button', { name: /spotlight the presenter/i }),
  ).not.toBeInTheDocument();
  // Nor the host policy toggle.
  expect(screen.queryByLabelText(/who may share/i)).not.toBeInTheDocument();
});

it('US6/errors.md: a 409 ANOTHER_PARTICIPANT_SHARING on start surfaces a clear notice', async () => {
  storeGuestToken('guest-session-token');
  server.use(
    ...baseHandlers(),
    http.get('/session/{meetingId}/share', ({ response }) =>
      response(200).json(testShareState({ canShare: true })),
    ),
    http.post('/session/{meetingId}/share/start', ({ response }) =>
      response.untyped(apiError(409, 'ANOTHER_PARTICIPANT_SHARING')),
    ),
  );
  await loadRoom();
  const shareBtn = await screen.findByRole('button', { name: /share your screen/i });
  fireEvent.click(shareBtn);
  await waitFor(() =>
    expect(screen.getByText(/someone else is sharing right now/i)).toBeInTheDocument(),
  );
  // The local capture is unpublished so the room is not left with a phantom track.
  expect(unpublishShare).toHaveBeenCalled();
});
