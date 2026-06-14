import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders } from '../test/test-utils';
import type { UseMediaRoomResult } from '../lib/media-room';

/**
 * Feature 005 — the in-session screen-share surface. The api-client is mocked at
 * the boundary; the media plane is a fake `useMediaRoom` result (the RN analogue of
 * apps/web mocking the livekit boundary). Covers: the server-gated Share control +
 * the mocked picker + start; request-to-share for an unauthorized participant; and
 * the host policy toggle. Server-authoritative state drives every affordance.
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

import { ScreenSharePanel } from '../components/session/screen-share-panel';
import type { ShareStateDto } from '../hooks/use-screen-share';

const get = mockGet;
const post = mockPost;

const publishShare = jest.fn(async () => 'SCREEN' as const);
const unpublishShare = jest.fn(async () => undefined);
const fakeMedia: UseMediaRoomResult = {
  handle: null,
  lifecycle: 'unavailable',
  quality: 'GOOD',
  activeSpeaker: null,
  audioFirst: false,
  remoteShareTrackId: null,
  noiseSuppressionAvailable: false,
  applyNoiseSuppression: jest.fn(async () => false),
  publishShare,
  unpublishShare,
  switchRoom: jest.fn(async () => undefined),
  pinnedTrackId: null,
  pinTrack: jest.fn(),
  clearPin: jest.fn(),
};

function shareState(over: Partial<ShareStateDto> = {}): ShareStateDto {
  return {
    meetingId: 'm1',
    mediaSessionId: 'ms-1',
    permissionMode: 'HOST_ONLY',
    maxConcurrentShares: 1,
    canShare: true,
    activeShare: null,
    spotlightParticipantId: null,
    recordingActive: false,
    pendingRequests: [],
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  publishShare.mockClear();
  unpublishShare.mockClear();
});

it('opens the picker and starts a share when the server permits it (US1)', async () => {
  post.mockResolvedValue(
    ok({
      shareEventId: 'se-1',
      mediaToken: 'augmented',
      serverUrl: null,
      contentType: 'SCREEN',
    }),
  );

  renderWithProviders(
    <ScreenSharePanel
      meetingId="m1"
      sessionToken="host-token"
      isHost
      shareState={shareState()}
      media={fakeMedia}
    />,
  );

  fireEvent.press(screen.getByRole('button', { name: 'Share my screen' }));

  // The media picker is opened FIRST, then the control plane records the start.
  await waitFor(() => expect(publishShare).toHaveBeenCalled());
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/share/start',
      expect.objectContaining({
        body: expect.objectContaining({ contentType: 'SCREEN' }),
      }),
    ),
  );
});

it('shows the request-to-share affordance for an unauthorized participant (US3)', async () => {
  post.mockResolvedValue(ok({ shareEventId: 'req-1', state: 'PENDING' }));

  renderWithProviders(
    <ScreenSharePanel
      meetingId="m1"
      sessionToken="guest-token"
      isHost={false}
      shareState={shareState({ canShare: false })}
      media={fakeMedia}
    />,
  );

  // A non-host who cannot share sees "Request to share", not "Share my screen".
  expect(screen.queryByRole('button', { name: 'Share my screen' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Request to share' }));

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/share/request',
      expect.objectContaining({ body: { sessionToken: 'guest-token' } }),
    ),
  );
  // The pending state is announced.
  expect(
    await screen.findByText('Your request to share is pending.'),
  ).toBeTruthy();
});

it('lets the host change the share policy (US2)', async () => {
  post.mockResolvedValue(
    ok({ permissionMode: 'ALL_PARTICIPANTS', changedByActor: 'acct:1' }),
  );
  void get;

  renderWithProviders(
    <ScreenSharePanel
      meetingId="m1"
      sessionToken="host-token"
      isHost
      shareState={shareState()}
      media={fakeMedia}
    />,
  );

  fireEvent.press(screen.getByRole('button', { name: 'Everyone' }));

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/share/permission/policy',
      expect.objectContaining({
        body: expect.objectContaining({ permissionMode: 'ALL_PARTICIPANTS' }),
      }),
    ),
  );
});

it('does not call start when the picker is cancelled (Edge Case)', async () => {
  publishShare.mockRejectedValueOnce(new Error('cancelled'));

  renderWithProviders(
    <ScreenSharePanel
      meetingId="m1"
      sessionToken="host-token"
      isHost
      shareState={shareState()}
      media={fakeMedia}
    />,
  );

  fireEvent.press(screen.getByRole('button', { name: 'Share my screen' }));

  await waitFor(() => expect(publishShare).toHaveBeenCalled());
  expect(post).not.toHaveBeenCalled();
});

it('surfaces a one-active-share conflict (US1)', async () => {
  post.mockResolvedValue(fail(409, 'ANOTHER_PARTICIPANT_SHARING'));

  renderWithProviders(
    <ScreenSharePanel
      meetingId="m1"
      sessionToken="host-token"
      isHost
      shareState={shareState()}
      media={fakeMedia}
    />,
  );

  fireEvent.press(screen.getByRole('button', { name: 'Share my screen' }));

  expect(
    await screen.findByText('Someone else is already sharing.'),
  ).toBeTruthy();
});
