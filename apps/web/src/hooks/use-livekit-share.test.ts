import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * T057 — the media-hook screen-share + per-viewer-pin spec (US1 publish/unpublish
 * + active remote share track; US5-AS4/AS5 pin precedence + clear-on-end). Drives
 * the REAL `use-livekit-room` hook with `lib/livekit` mocked at the module
 * boundary (no live SFU, no real `getDisplayMedia`). The control plane is tested
 * elsewhere; here we prove the media-plane glue and the client-only pin state.
 */

const startScreenShare = vi.fn(async () => 'WINDOW' as const);
const stopScreenShare = vi.fn(async () => undefined);
let remoteShareId: string | null = null;

// A minimal fake Room: records event handlers so the test can fire them.
const handlers = new Map<string, (arg: unknown) => void>();
const fakeRoom = {
  on: (event: string, cb: (arg: unknown) => void) => {
    handlers.set(event, cb);
    return fakeRoom;
  },
  localParticipant: {},
  remoteParticipants: new Map(),
};

vi.mock('../lib/livekit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/livekit')>();
  return {
    ...actual,
    createRoom: () => fakeRoom,
    connectRoom: vi.fn(async () => undefined),
    disconnectRoom: vi.fn(async () => undefined),
    startScreenShare: () => startScreenShare(),
    stopScreenShare: () => stopScreenShare(),
    getRemoteShareTrackId: () => remoteShareId,
  };
});

afterEach(() => {
  handlers.clear();
  remoteShareId = null;
  vi.clearAllMocks();
});

it('US1: publishShare returns the captured content type and reaches the SDK boundary', async () => {
  const { useLiveKitRoom } = await import('./use-livekit-room');
  const { result } = renderHook(() =>
    useLiveKitRoom({ serverUrl: 'wss://sfu.test', token: 'tok' }),
  );
  let contentType: string | null = null;
  await act(async () => {
    contentType = await result.current.publishShare();
  });
  expect(startScreenShare).toHaveBeenCalledTimes(1);
  expect(contentType).toBe('WINDOW');
});

it('US1: publishShare resolves null and does NOT touch the SDK when there is no live SFU', async () => {
  const { useLiveKitRoom } = await import('./use-livekit-room');
  const { result } = renderHook(() =>
    useLiveKitRoom({ serverUrl: null, token: null }),
  );
  let contentType: string | null = 'SCREEN';
  await act(async () => {
    contentType = await result.current.publishShare();
  });
  expect(contentType).toBeNull();
  expect(startScreenShare).not.toHaveBeenCalled();
});

it('US1: the active remote share track is exposed and clears when the share ends', async () => {
  const { useLiveKitRoom } = await import('./use-livekit-room');
  const { RoomEvent } = await import('../lib/livekit');
  remoteShareId = 'share-track-1';
  const { result } = renderHook(() =>
    useLiveKitRoom({ serverUrl: 'wss://sfu.test', token: 'tok' }),
  );
  // A remote share track is subscribed → exposed to the room.
  act(() => handlers.get(RoomEvent.TrackSubscribed)?.({}));
  await waitFor(() => expect(result.current.remoteShareTrackId).toBe('share-track-1'));
  // The share ends → the focused share track clears (no stale tile).
  remoteShareId = null;
  act(() => handlers.get(RoomEvent.TrackUnsubscribed)?.({}));
  await waitFor(() => expect(result.current.remoteShareTrackId).toBeNull());
});

it('US5-AS5: a shared-content pin clears when the share ends (no live SFU → clears immediately)', async () => {
  const { useLiveKitRoom, SHARE_PIN_SENTINEL } = await import('./use-livekit-room');
  const { result } = renderHook(() =>
    useLiveKitRoom({ serverUrl: null, token: null }),
  );
  act(() => result.current.pinTrack(SHARE_PIN_SENTINEL));
  // remoteShareTrackId is null (no SFU) → the clear-on-end effect drops the
  // shared-content pin so there is never a stale pinned tile.
  await waitFor(() => expect(result.current.pinnedTrackId).toBeNull());
});

it('US5-AS4: a participant pin persists (viewer-local precedence) until the viewer unpins', async () => {
  const { useLiveKitRoom } = await import('./use-livekit-room');
  const { result } = renderHook(() =>
    useLiveKitRoom({ serverUrl: 'wss://sfu.test', token: 'tok' }),
  );
  // A participant-identity pin is not the shared-content sentinel → it is the
  // viewer's personal focus and persists (precedence over spotlight, client-side).
  act(() => result.current.pinTrack('p-123'));
  expect(result.current.pinnedTrackId).toBe('p-123');
  act(() => result.current.clearPin());
  expect(result.current.pinnedTrackId).toBeNull();
});
