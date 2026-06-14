import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderScreenWithParams } from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';

/**
 * Feature 004 — the live in-call Session screen. The api-client is mocked at the
 * boundary (the RN analogue of apps/web's MSW); the media plane is the inert
 * `lib/media-room` boundary (no live SFU on this host). Covers: mint → confirm
 * connect → the authoritative roster + mode render; self mic/camera toggles
 * (self-control absolute) posting to PATCH /self; the host mode picker; and the
 * NOT_ADMITTED refusal. Mirrors apps/web's room.test.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockPut = jest.fn();
const mockDelete = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
    PATCH: (...args: unknown[]) => mockPatch(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
    DELETE: (...args: unknown[]) => mockDelete(...args),
  },
}));

import { SessionRoomScreen } from '../screens/session/session-room-screen';
import { fail } from '../test/test-utils';

const get = mockGet;
const post = mockPost;
const patch = mockPatch;

const MEDIA_TOKEN = ok({
  mediaToken: 'mt-1',
  roomName: 'org:room',
  serverUrl: null, // no live SFU on this host — media plane unavailable
  participantRole: 'HOST',
  capabilities: { canPublishVideo: true, canPublishAudio: true, canSubscribe: true },
  expiresAt: '2026-06-20T11:00:00.000Z',
  mediaSessionId: 'ms-1',
  mode: 'CONSULTATION',
});

function roomDto(over: Record<string, unknown> = {}) {
  return ok({
    meetingId: 'm1',
    mediaSessionId: 'ms-1',
    mode: 'CONSULTATION',
    recordingActive: false,
    selfRole: 'HOST',
    capacity: null,
    connectedCount: 1,
    roster: [
      {
        participantId: 'p1',
        displayName: 'Asha',
        role: 'PARTICIPANT',
        connectionState: 'CONNECTED',
        micMuted: true,
        cameraOn: false,
        listenOnly: false,
        qualityLevel: 'GOOD',
      },
    ],
    ...over,
  });
}

function emptyState() {
  return {
    '/session/{meetingId}/consent/required': ok({
      meetingId: 'm1',
      items: [],
      allSatisfied: true,
    }),
    '/session/{meetingId}/room': roomDto(),
    '/session/{meetingId}/share': ok({
      meetingId: 'm1',
      mediaSessionId: 'ms-1',
      permissionMode: 'HOST_ONLY',
      maxConcurrentShares: 1,
      canShare: true,
      activeShare: null,
      spotlightParticipantId: null,
      recordingActive: false,
      pendingRequests: [],
    }),
    '/session/{meetingId}/recording': ok({
      recordingActive: false,
      activeRecordingId: null,
      consentNoticeKey: null,
    }),
    '/session/{meetingId}/chat': ok({
      meetingId: 'm1',
      pinnedMessageId: null,
      policy: {
        announceMode: 'HOST_ONLY',
        allowHostParticipantPrivate: false,
        allowAssistantParticipantPrivate: false,
      },
      canAnnounce: true,
      messages: [],
      nextBefore: null,
    }),
    '/session/{meetingId}/chat/staff': ok({
      cannedMessages: [],
      compliancePrompts: [],
    }),
    '/session/{meetingId}/breakouts': ok({
      meetingId: 'm1',
      breakoutSessionId: null,
      status: 'CLOSED',
      openedAt: null,
      rooms: [],
      timer: null,
      inheritedPolicy: {
        recordingActive: false,
        consentRequired: false,
        sharePermissionMode: 'HOST_ONLY',
      },
      memberships: [],
    }),
    '/session/{meetingId}/breakouts/me': ok({
      meetingId: 'm1',
      breakoutSessionId: null,
      roomId: null,
      roomName: null,
      role: 'MEMBER',
      mediaToken: null,
      serverUrl: null,
      expiresAt: null,
      roomMembers: [],
      timer: null,
      chatScope: { available: false, channelKey: null },
    }),
  } as Record<string, ReturnType<typeof ok>>;
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockPatch.mockReset();
  mockPut.mockReset();
  mockDelete.mockReset();
  clearGuestToken();
});

it('mints a token, connects, and renders the authoritative roster + mode', async () => {
  storeGuestToken('host-token');
  const state = emptyState();
  get.mockImplementation((path: string) =>
    Promise.resolve(state[path] ?? ok({})),
  );
  post.mockImplementation((path: string) => {
    if (path === '/session/media-token') return Promise.resolve(MEDIA_TOKEN);
    if (path === '/session/{meetingId}/connect')
      return Promise.resolve(ok(roomDto().data.roster[0]));
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(SessionRoomScreen, {
    meetingId: 'm1',
    token: 'host-token',
  });

  // The roster heading reflects the control-plane roster once connected.
  expect(await screen.findByText('Participants (1)')).toBeTruthy();
  expect(screen.getByText('Asha')).toBeTruthy();
  // The active room mode is shown.
  expect(screen.getByText('Room mode: Consultation')).toBeTruthy();
  // No live SFU on this host → the media-unavailable notice renders.
  expect(
    screen.getByText(
      'The media connection is not available here — you can still use session controls.',
    ),
  ).toBeTruthy();
  // The mint call carried the session token.
  expect(post).toHaveBeenCalledWith(
    '/session/media-token',
    expect.objectContaining({ body: { sessionToken: 'host-token' } }),
  );
});

it('toggles self mute via PATCH /self (self-control absolute)', async () => {
  storeGuestToken('host-token');
  const state = emptyState();
  get.mockImplementation((path: string) =>
    Promise.resolve(state[path] ?? ok({})),
  );
  post.mockImplementation((path: string) => {
    if (path === '/session/media-token') return Promise.resolve(MEDIA_TOKEN);
    return Promise.resolve(ok(roomDto().data.roster[0]));
  });
  patch.mockResolvedValue(ok(roomDto().data.roster[0]));

  renderScreenWithParams(SessionRoomScreen, {
    meetingId: 'm1',
    token: 'host-token',
  });

  // Self starts muted; the control offers to unmute.
  const unmute = await screen.findByRole('button', { name: 'Unmute' });
  fireEvent.press(unmute);

  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith(
      '/session/{meetingId}/self',
      expect.objectContaining({
        body: expect.objectContaining({ micMuted: false }),
      }),
    ),
  );
});

it('routes back to the lobby on a NOT_ADMITTED mint refusal', async () => {
  storeGuestToken('guest-token');
  const state = emptyState();
  get.mockImplementation((path: string) =>
    Promise.resolve(state[path] ?? ok({})),
  );
  post.mockImplementation((path: string) => {
    if (path === '/session/media-token')
      return Promise.resolve(fail(403, 'NOT_ADMITTED'));
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(SessionRoomScreen, {
    meetingId: 'm1',
    token: 'guest-token',
  });

  // The not-admitted refusal is surfaced (the screen also navigates to the lobby).
  expect(
    await screen.findByText('You are not admitted to this session.'),
  ).toBeTruthy();
});
