import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Mockable media-plane boundary for the mobile client (mirrors apps/web's
 * `lib/livekit.ts` + `use-livekit-room.ts` intent). The actual SFU transport is
 * the `@livekit/react-native` SDK, a NATIVE-runtime concern that cannot run on
 * this Windows JS host (no device, no native modules), so ALL media access lives
 * behind this seam:
 *
 *  - the default `connectMediaRoom` factory returns an INERT room handle (no-ops)
 *    so the screen renders from the control plane only — the React-Native SDK is
 *    wired on a capable host/CI later without touching the screens;
 *  - tests inject a fake handle through `connectMediaRoom` (the RN analogue of how
 *    apps/web mocks the `livekit-client` boundary) to drive the lifecycle / share
 *    / pin paths without a live connection.
 *
 * The media SDK manages media streams directly — NOT via TanStack Query (Article
 * XIX applies to the API client, not a media transport). When `serverUrl` is null
 * (dev/test — no in-region SFU) the hook stays in the `unavailable` lifecycle and
 * the room renders from the authoritative control plane.
 */

/** Wire content-type for the share API, derived from the captured display source. */
export type ShareContentType = 'SCREEN' | 'WINDOW' | 'TAB';

export type MediaLifecycle =
  | 'unavailable' // serverUrl null — no live SFU in this environment
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type QualityLevel = 'GOOD' | 'FAIR' | 'POOR' | 'UNKNOWN';

/**
 * The stable id used to pin "the shared content" (005 US5). The shared track's
 * SDK id is not known to the screen (it lives in the media handle), so the viewer
 * pins this sentinel; the handle clears it when the share ends. Participant tiles
 * pin their own participant id instead.
 */
export const SHARE_PIN_SENTINEL = 'shared-content';

/**
 * An opaque media-room handle. The screens never read SDK internals through it —
 * they observe lifecycle/quality/active-speaker via the `useMediaRoom` hook and
 * call the imperative capture/share methods. The default handle is inert.
 */
export interface MediaRoomHandle {
  /** Capture + publish a local screen-share track (005 US1). Resolves the content
   * type the platform reported, or null when there is no live SFU (the control
   * plane still records the start; the track is mocked). Rejects only when the
   * capture is cancelled/denied (a client condition, never an auth denial). */
  publishShare: () => Promise<ShareContentType | null>;
  /** Stop + unpublish the local screen-share track (005 US1). Safe no-op w/o SFU. */
  unpublishShare: () => Promise<void>;
  /** Switch the live SFU room to a breakout target credential (007), or back to
   * main when token is null. Mocked in tests; safe no-op when serverUrl is null. */
  switchRoom: (serverUrl: string | null, token: string | null) => Promise<void>;
  /** Apply/remove outgoing-audio noise suppression (self-only). Resolves whether
   * it was applied; false when no live SFU / the platform rejected it. */
  applyNoiseSuppression: (enabled: boolean) => Promise<boolean>;
  /** Tear down the connection (idempotent). */
  close: () => void;
}

export interface MediaRoomEvents {
  /** Lifecycle transitions reported by the transport. */
  onLifecycle?: (state: MediaLifecycle) => void;
  /** Coarse local connection-quality changes (own indicator). */
  onQuality?: (level: QualityLevel) => void;
  /** Stabilized active-speaker identity changes (null on silence). */
  onActiveSpeaker?: (identity: string | null) => void;
  /** Sustained-low-bandwidth audio-first fallback toggled. */
  onAudioFirst?: (audioFirst: boolean) => void;
  /** The active remote share track id changed (null when no one is sharing). */
  onRemoteShare?: (trackId: string | null) => void;
}

export interface MediaRoomConnectOptions extends MediaRoomEvents {
  serverUrl: string | null;
  token: string | null;
  audioDeviceId?: string | null;
  videoDeviceId?: string | null;
}

/**
 * Default boundary implementation: an inert handle. The native `@livekit/
 * react-native` transport is wired on a capable host; until then the screens
 * render from the control plane. The callbacks are referenced so the signature
 * stays honest and lint-clean; when `serverUrl` is present we still report the
 * `connecting` lifecycle so the UI is consistent with a real attempt.
 */
export function connectMediaRoom(
  options: MediaRoomConnectOptions,
): MediaRoomHandle {
  // No live SFU on this host — report the appropriate initial lifecycle and keep
  // the handle inert. A capable-host implementation replaces this whole factory.
  options.onLifecycle?.(options.serverUrl === null ? 'unavailable' : 'connecting');
  return {
    publishShare: () => Promise.resolve(null),
    unpublishShare: () => Promise.resolve(),
    switchRoom: () => Promise.resolve(),
    applyNoiseSuppression: () => Promise.resolve(false),
    close: () => undefined,
  };
}

export interface UseMediaRoomInput {
  serverUrl: string | null;
  token: string | null;
  audioDeviceId?: string | null;
  videoDeviceId?: string | null;
}

export interface UseMediaRoomResult {
  handle: MediaRoomHandle | null;
  lifecycle: MediaLifecycle;
  quality: QualityLevel;
  activeSpeaker: string | null;
  audioFirst: boolean;
  remoteShareTrackId: string | null;
  noiseSuppressionAvailable: boolean;
  applyNoiseSuppression: (enabled: boolean) => Promise<boolean>;
  publishShare: () => Promise<ShareContentType | null>;
  unpublishShare: () => Promise<void>;
  switchRoom: (serverUrl: string | null, token: string | null) => Promise<void>;
  /** The viewer's personal pinned track id (005 US5, client-only — no API). */
  pinnedTrackId: string | null;
  pinTrack: (trackId: string) => void;
  clearPin: () => void;
}

/**
 * React adapter over the `connectMediaRoom` boundary (mirrors apps/web's
 * `useLiveKitRoom`). Connects when a credential is present, exposes the observed
 * lifecycle/quality/active-speaker/share signals, and owns the viewer's personal
 * pin (client-only). When `serverUrl` is null the room stays `unavailable` and the
 * screen renders from the control plane. The boundary is mocked in tests.
 */
export function useMediaRoom(input: UseMediaRoomInput): UseMediaRoomResult {
  const { serverUrl, token } = input;
  const [handle, setHandle] = useState<MediaRoomHandle | null>(null);
  const [lifecycle, setLifecycle] = useState<MediaLifecycle>(
    serverUrl === null ? 'unavailable' : 'connecting',
  );
  const [quality, setQuality] = useState<QualityLevel>('UNKNOWN');
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(null);
  const [audioFirst, setAudioFirst] = useState(false);
  const [remoteShareTrackId, setRemoteShareTrackId] = useState<string | null>(null);
  const [noiseSuppressionAvailable, setNoiseSuppressionAvailable] = useState(
    serverUrl !== null,
  );
  const [pinnedTrackId, setPinnedTrackId] = useState<string | null>(null);
  const handleRef = useRef<MediaRoomHandle | null>(null);

  useEffect(() => {
    // No live SFU in this environment — render from the control plane only.
    if (serverUrl === null || token === null || token === '') {
      setLifecycle(serverUrl === null ? 'unavailable' : 'connecting');
      return;
    }
    const connectOptions: MediaRoomConnectOptions = {
      serverUrl,
      token,
      ...(input.audioDeviceId != null ? { audioDeviceId: input.audioDeviceId } : {}),
      ...(input.videoDeviceId != null ? { videoDeviceId: input.videoDeviceId } : {}),
      onLifecycle: setLifecycle,
      onQuality: setQuality,
      onActiveSpeaker: setActiveSpeaker,
      onAudioFirst: setAudioFirst,
      onRemoteShare: setRemoteShareTrackId,
    };
    const h = connectMediaRoom(connectOptions);
    handleRef.current = h;
    setHandle(h);
    return () => {
      h.close();
      handleRef.current = null;
      setHandle(null);
    };
    // Reconnect only when the credential/server changes; device ids are read at
    // connect time (not by reconnecting).
  }, [serverUrl, token]);

  const applyNoiseSuppression = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      const current = handleRef.current;
      if (current === null) {
        setNoiseSuppressionAvailable(false);
        return false;
      }
      const applied = await current.applyNoiseSuppression(enabled);
      setNoiseSuppressionAvailable(applied);
      return applied;
    },
    [],
  );

  const publishShare = useCallback(async (): Promise<ShareContentType | null> => {
    const current = handleRef.current;
    if (current === null) return null;
    return current.publishShare();
  }, []);

  const unpublishShare = useCallback(async (): Promise<void> => {
    const current = handleRef.current;
    if (current === null) return;
    await current.unpublishShare();
  }, []);

  const switchRoom = useCallback(
    async (nextUrl: string | null, nextToken: string | null): Promise<void> => {
      const current = handleRef.current;
      if (current === null) return;
      await current.switchRoom(nextUrl, nextToken);
    },
    [],
  );

  const pinTrack = useCallback((trackId: string): void => {
    setPinnedTrackId(trackId);
  }, []);

  const clearPin = useCallback((): void => {
    setPinnedTrackId(null);
  }, []);

  // The personal pin clears when the pinned SHARE content ends (005 US5). Pins on
  // participant tiles persist (they are participant identities, not the sentinel).
  useEffect(() => {
    if (
      pinnedTrackId === SHARE_PIN_SENTINEL &&
      remoteShareTrackId === null
    ) {
      setPinnedTrackId(null);
    }
  }, [pinnedTrackId, remoteShareTrackId]);

  return useMemo(
    () => ({
      handle,
      lifecycle,
      quality,
      activeSpeaker,
      audioFirst,
      remoteShareTrackId,
      noiseSuppressionAvailable,
      applyNoiseSuppression,
      publishShare,
      unpublishShare,
      switchRoom,
      pinnedTrackId,
      pinTrack,
      clearPin,
    }),
    [
      handle,
      lifecycle,
      quality,
      activeSpeaker,
      audioFirst,
      remoteShareTrackId,
      noiseSuppressionAvailable,
      applyNoiseSuppression,
      publishShare,
      unpublishShare,
      switchRoom,
      pinnedTrackId,
      pinTrack,
      clearPin,
    ],
  );
}
