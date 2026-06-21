import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ConnectionQuality,
  ConnectionState,
  RoomEvent,
  connectRoom,
  createRoom,
  disconnectRoom,
  getRemoteShareTrackId,
  setNoiseSuppression,
  startScreenShare,
  stopScreenShare,
  type Room,
  type ShareContentType,
} from '../lib/livekit';

/**
 * T041/T057/T060 — the media-room hook (R12). Wraps `livekit-client`: connects
 * with serverUrl + mediaToken, applies the selected devices, surfaces
 * active-speaker + connection-quality signals, and handles reconnection /
 * degradation. NOT TanStack Query (the media SDK manages streams directly). When
 * serverUrl is null (dev/test — no live SFU) it stays in a "media plane
 * unavailable" state and the room renders from the control plane only. Mocked at
 * the `lib/livekit` boundary in tests — no live connection.
 */

export type MediaLifecycle =
  | 'unavailable' // serverUrl null — no live SFU in this environment
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type QualityLevel = 'GOOD' | 'FAIR' | 'POOR' | 'UNKNOWN';

/**
 * The stable id used to pin "the shared content" (US5). The shared track's SDK id
 * is not known to the room component (it lives in the media hook), so the viewer
 * pins this sentinel; the hook clears it automatically when the share ends
 * (US5-AS5). Participant tiles pin their own participant id instead.
 */
export const SHARE_PIN_SENTINEL = 'shared-content';

export interface UseLiveKitRoomInput {
  serverUrl: string | null;
  token: string | null;
  audioDeviceId?: string | null;
  videoDeviceId?: string | null;
  /** Sustained-low-bandwidth seconds before audio-first is forced (R3/FR-015). */
  lowBandwidthSustainedSec?: number;
  /**
   * The room host's identity (FR-020 silence default). When no one has spoken
   * yet, the active-speaker focus defaults to the host rather than to null so the
   * active-speaker layout never starts blank or flickers. Optional — when absent,
   * the default is simply the last active speaker (or null until someone speaks).
   */
  hostIdentity?: string | null;
  /**
   * Stabilization window (ms) for active-speaker focus (FR-020 debounce). A new
   * speaker must hold the floor for at least this long before the focus follows
   * them, so transient bursts / background noise do not flicker the focused tile.
   * Defaults to a short conversational delay; configurable for tests.
   */
  activeSpeakerDebounceMs?: number;
}

export interface UseLiveKitRoomResult {
  room: Room | null;
  lifecycle: MediaLifecycle;
  /** The local participant's coarse connection quality (own indicator). */
  quality: QualityLevel;
  /**
   * The stabilized (debounced) active-speaker identity (FR-020). A new speaker is
   * adopted only after holding the floor for the stabilization window, so the
   * focus does not flicker on transient bursts. On silence it retains the last
   * active speaker; before anyone has spoken it defaults to the host identity (or
   * null when no host identity was supplied).
   */
  activeSpeaker: string | null;
  /** True when sustained low bandwidth forced an audio-first fallback. */
  audioFirst: boolean;
  /**
   * False when the outgoing-audio noise filter cannot be applied (no live SFU,
   * or the device/environment rejected it). Audio still functions either way
   * (US7 Edge Case) — the UI informs the participant rather than blocking.
   */
  noiseSuppressionAvailable: boolean;
  /**
   * Apply (or remove) outgoing-audio noise suppression (US7-AS1/AS2). Self-only.
   * Resolves to whether it was applied; on failure it flips
   * `noiseSuppressionAvailable` to false and resolves false (audio unaffected).
   */
  applyNoiseSuppression: (enabled: boolean) => Promise<boolean>;
  /**
   * Capture + publish a local screen-share track (US1). Opens the browser
   * `getDisplayMedia` picker and resolves the content type the browser reported
   * (screen / window / tab) so the caller can pass it to `POST /share/start`.
   * When there is no live media plane (serverUrl null) it resolves `null` and the
   * share is mocked — the control plane still records the start. Rejects only if
   * the picker is cancelled / capture denied (a client condition, not an auth
   * denial); the caller then does NOT call start.
   */
  publishShare: () => Promise<ShareContentType | null>;
  /** Stop + unpublish the local screen-share track (US1). Safe no-op with no SFU. */
  unpublishShare: () => Promise<void>;
  /**
   * The active REMOTE screen-share track id in focus (US1 delivery), or null when
   * no one is sharing / no live SFU. Distinct from the camera track.
   */
  remoteShareTrackId: string | null;
  /**
   * The viewer's personal pinned track id (US5, client-only — no API, no audit).
   * A pin takes precedence over the room spotlight / active speaker for THIS
   * viewer only (FR-021/FR-022) and clears when the pinned content ends (FR-023).
   */
  pinnedTrackId: string | null;
  /** Pin a track for this viewer only (US5). No network request. */
  pinTrack: (trackId: string) => void;
  /** Clear this viewer's personal pin (US5). No network request. */
  clearPin: () => void;
  /** Manually leave the room. */
  leave: () => Promise<void>;
}

function mapQuality(q: ConnectionQuality): QualityLevel {
  switch (q) {
    case ConnectionQuality.Excellent:
    case ConnectionQuality.Good:
      return 'GOOD';
    case ConnectionQuality.Poor:
      return 'POOR';
    default:
      return 'UNKNOWN';
  }
}

export function useLiveKitRoom(input: UseLiveKitRoomInput): UseLiveKitRoomResult {
  const { serverUrl, token, hostIdentity } = input;
  const [room, setRoom] = useState<Room | null>(null);
  const [lifecycle, setLifecycle] = useState<MediaLifecycle>(
    serverUrl === null ? 'unavailable' : 'connecting',
  );
  const [quality, setQuality] = useState<QualityLevel>('UNKNOWN');
  // FR-020: default the focus to the host until someone actually speaks, so the
  // active-speaker layout never starts blank.
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(hostIdentity ?? null);
  const [audioFirst, setAudioFirst] = useState(false);
  // No live SFU (serverUrl null) → the filter cannot be applied here.
  const [noiseSuppressionAvailable, setNoiseSuppressionAvailable] = useState(
    serverUrl !== null,
  );
  // The active remote share track (US1 delivery) + the viewer's personal pin (US5).
  const [remoteShareTrackId, setRemoteShareTrackId] = useState<string | null>(null);
  const [pinnedTrackId, setPinnedTrackId] = useState<string | null>(null);
  const roomRef = useRef<Room | null>(null);
  const poorSinceRef = useRef<number | null>(null);
  // Active-speaker stabilization state (FR-020): the currently-committed speaker,
  // the pending candidate awaiting the debounce window, and that window's timer.
  const committedSpeakerRef = useRef<string | null>(hostIdentity ?? null);
  const pendingSpeakerRef = useRef<string | null>(null);
  const speakerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True once a real speaker has been committed. Before that, the silence default
  // tracks the host identity (which may arrive after mount, with the roster);
  // after it, silence retains the last actual speaker and host changes no longer
  // move the focus (FR-020 "last active speaker or host").
  const hasRealSpeakerRef = useRef(false);

  const lowBwMs = (input.lowBandwidthSustainedSec ?? 8) * 1000;
  const speakerDebounceMs = input.activeSpeakerDebounceMs ?? 1500;

  const leave = useCallback(async () => {
    const current = roomRef.current;
    if (current !== null) {
      await disconnectRoom(current);
      roomRef.current = null;
      setRoom(null);
    }
    setLifecycle((prev) => (prev === 'unavailable' ? prev : 'disconnected'));
  }, []);

  const applyNoiseSuppression = useCallback(async (enabled: boolean): Promise<boolean> => {
    const current = roomRef.current;
    // No live media plane — nothing to apply; the preference is still recorded
    // by the caller (server-side), but the filter is unavailable in this env.
    if (current === null) {
      setNoiseSuppressionAvailable(false);
      return false;
    }
    try {
      await setNoiseSuppression(current, enabled);
      setNoiseSuppressionAvailable(true);
      return true;
    } catch {
      // Device/environment rejected the constraint — inform, don't block audio.
      setNoiseSuppressionAvailable(false);
      return false;
    }
  }, []);

  const publishShare = useCallback(async (): Promise<ShareContentType | null> => {
    const current = roomRef.current;
    // No live media plane — the control plane still records the start; the share
    // track is mocked. Default the reported source kind to a full screen.
    if (current === null) return null;
    return startScreenShare(current);
  }, []);

  const unpublishShare = useCallback(async (): Promise<void> => {
    const current = roomRef.current;
    if (current === null) return;
    await stopScreenShare(current);
  }, []);

  const pinTrack = useCallback((trackId: string): void => {
    setPinnedTrackId(trackId);
  }, []);

  const clearPin = useCallback((): void => {
    setPinnedTrackId(null);
  }, []);

  useEffect(() => {
    // No live SFU in this environment — render from the control plane only.
    if (serverUrl === null || token === null || token === '') {
      setLifecycle(serverUrl === null ? 'unavailable' : 'connecting');
      return;
    }

    let cancelled = false;
    const r = createRoom();
    roomRef.current = r;
    setRoom(r);

    r.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
      if (state === ConnectionState.Connected) setLifecycle('connected');
      else if (state === ConnectionState.Reconnecting) setLifecycle('reconnecting');
      else if (state === ConnectionState.Disconnected) setLifecycle('disconnected');
      else if (state === ConnectionState.Connecting) setLifecycle('connecting');
    });

    // US1 delivery: track the active remote screen-share so the room can render
    // the shared content distinct from the camera. Re-derived on every
    // (un)subscribe so a stopped/taken-over share clears the focused tile.
    const refreshRemoteShare = (): void => {
      setRemoteShareTrackId(getRemoteShareTrackId(r));
    };
    r.on(RoomEvent.TrackSubscribed, refreshRemoteShare);
    r.on(RoomEvent.TrackUnsubscribed, refreshRemoteShare);
    r.on(RoomEvent.LocalTrackPublished, refreshRemoteShare);
    r.on(RoomEvent.LocalTrackUnpublished, refreshRemoteShare);

    r.on(RoomEvent.ConnectionQualityChanged, (q: ConnectionQuality) => {
      const level = mapQuality(q);
      setQuality(level);
      // Sustained-low-bandwidth → force audio-first (FR-015/R3).
      if (level === 'POOR') {
        const now = Date.now();
        poorSinceRef.current ??= now;
        if (now - poorSinceRef.current >= lowBwMs) setAudioFirst(true);
      } else {
        poorSinceRef.current = null;
        if (level === 'GOOD') setAudioFirst(false);
      }
    });

    const clearSpeakerTimer = (): void => {
      if (speakerTimerRef.current !== null) {
        clearTimeout(speakerTimerRef.current);
        speakerTimerRef.current = null;
      }
    };

    // FR-020: stabilize (debounce) the active-speaker focus so it does not
    // flicker rapidly among speakers or on transient noise, and keep a sensible
    // default on silence (last active speaker, or the host before anyone speaks).
    r.on(RoomEvent.ActiveSpeakersChanged, (speakers: { identity: string }[]) => {
      const candidate = speakers.length > 0 ? (speakers[0]?.identity ?? null) : null;

      // Silence: retain the last committed speaker (do NOT clear to null) and
      // abandon any speaker change that had not yet been committed.
      if (candidate === null) {
        pendingSpeakerRef.current = null;
        clearSpeakerTimer();
        return;
      }

      // The current speaker is already focused, or is the same as a pending
      // change — nothing new to stabilize; drop any stale pending timer.
      if (candidate === committedSpeakerRef.current) {
        pendingSpeakerRef.current = null;
        clearSpeakerTimer();
        return;
      }

      // A different speaker: (re)start the stabilization window. The focus only
      // follows once they have held the floor for `speakerDebounceMs`, so a
      // transient burst that yields back before the window never moves the focus.
      if (candidate !== pendingSpeakerRef.current) {
        pendingSpeakerRef.current = candidate;
        clearSpeakerTimer();
        speakerTimerRef.current = setTimeout(() => {
          speakerTimerRef.current = null;
          const next = pendingSpeakerRef.current;
          pendingSpeakerRef.current = null;
          if (next !== null) {
            committedSpeakerRef.current = next;
            hasRealSpeakerRef.current = true;
            setActiveSpeaker(next);
          }
        }, speakerDebounceMs);
      }
    });

    void connectRoom(r, serverUrl, token, {
      ...(input.audioDeviceId != null ? { audioDeviceId: input.audioDeviceId } : {}),
      ...(input.videoDeviceId != null ? { videoDeviceId: input.videoDeviceId } : {}),
    }).catch(() => {
      if (!cancelled) setLifecycle('disconnected');
    });

    return () => {
      cancelled = true;
      clearSpeakerTimer();
      pendingSpeakerRef.current = null;
      void disconnectRoom(r);
      roomRef.current = null;
    };
    // Reconnect only when the credential/server changes; device ids are read at
    // connect time and applied via switchActiveDevice, not by reconnecting.
    // `hostIdentity`/`speakerDebounceMs` are read at connect time (silence
    // default + stabilization window) and intentionally do not force a reconnect.
  }, [serverUrl, token]);

  // FR-020 silence default: while no real speaker has been committed yet, track
  // the host identity as the default focus (the roster — and thus the host — may
  // resolve after this hook mounts). Once a real speaker has spoken, the focus
  // stays on the last active speaker and host changes no longer move it.
  useEffect(() => {
    if (hasRealSpeakerRef.current) return;
    const next = hostIdentity ?? null;
    committedSpeakerRef.current = next;
    setActiveSpeaker(next);
  }, [hostIdentity]);

  // US5-AS5: a personal pin clears when the pinned content ends. When the pinned
  // track is the remote share and that share ends (remoteShareTrackId no longer
  // matches), drop the pin so the view returns to the default rather than holding
  // a stale tile. Pins on other tiles persist (they are participant identities).
  useEffect(() => {
    if (
      pinnedTrackId !== null &&
      remoteShareTrackId === null &&
      pinnedTrackId === SHARE_PIN_SENTINEL
    ) {
      setPinnedTrackId(null);
    }
  }, [pinnedTrackId, remoteShareTrackId]);

  return useMemo(
    () => ({
      room,
      lifecycle,
      quality,
      activeSpeaker,
      audioFirst,
      noiseSuppressionAvailable,
      applyNoiseSuppression,
      publishShare,
      unpublishShare,
      remoteShareTrackId,
      pinnedTrackId,
      pinTrack,
      clearPin,
      leave,
    }),
    [
      room,
      lifecycle,
      quality,
      activeSpeaker,
      audioFirst,
      noiseSuppressionAvailable,
      applyNoiseSuppression,
      publishShare,
      unpublishShare,
      remoteShareTrackId,
      pinnedTrackId,
      pinTrack,
      clearPin,
      leave,
    ],
  );
}
