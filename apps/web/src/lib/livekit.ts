import {
  ConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';

/**
 * T040/T041 — the thin, MOCKABLE `livekit-client` boundary (R11/R12). All media-
 * plane access goes through this module so tests mock it at the module boundary
 * (no live connection). The media SDK manages media streams directly — NOT via
 * TanStack Query (Article XIX applies to the API client, not a media transport).
 *
 * When `serverUrl` is null (dev/test — no live SFU) the caller never calls
 * `connectRoom`; the room renders from the control plane only.
 */

export type { Room };
export { ConnectionQuality, ConnectionState, RoomEvent, Track };

/** Wire content-type for the API, derived from the browser display surface. */
export type ShareContentType = 'SCREEN' | 'WINDOW' | 'TAB';

/** Create a Room instance (adaptive stream + dynacast for bandwidth, R3). */
export function createRoom(): Room {
  return new Room({
    adaptiveStream: true,
    dynacast: true,
  });
}

/**
 * Connect to the SFU with the minted credential and apply the selected devices.
 * Never called when serverUrl is null. Mocked in tests.
 */
export async function connectRoom(
  room: Room,
  serverUrl: string,
  token: string,
  devices: { audioDeviceId?: string; videoDeviceId?: string },
): Promise<void> {
  await room.connect(serverUrl, token);
  if (devices.audioDeviceId !== undefined) {
    await room.switchActiveDevice('audioinput', devices.audioDeviceId);
  }
  if (devices.videoDeviceId !== undefined) {
    await room.switchActiveDevice('videoinput', devices.videoDeviceId);
  }
}

export async function disconnectRoom(room: Room): Promise<void> {
  await room.disconnect();
}

/**
 * T074 — switch the live SFU room (feature 007 breakouts). Leaves the current room
 * and joins the target room with the breakout target-room credential (or rejoins
 * the main room with the 004 token on return). This is the ONLY place the breakout
 * media plane is touched; it is mocked at this module boundary in tests.
 *
 * When `serverUrl` is null (dev/test — no live SFU, or `LIVEKIT_URL` empty) it does
 * NOT open a real join: it disconnects the current room (so the participant leaves
 * the source) and resolves without connecting — the UI renders "media plane
 * unavailable" and the control plane is authoritative for the placement (the 004
 * behavior). The membership row, not the media op, is the truth (FR-007).
 */
export async function switchRoom(
  room: Room,
  serverUrl: string | null,
  token: string | null,
): Promise<void> {
  await room.disconnect();
  if (serverUrl === null || token === null) return;
  await room.connect(serverUrl, token);
}

/**
 * Apply (or remove) background-noise suppression on the local participant's
 * OUTGOING audio (US7). This is the audio-processing seam: it re-publishes the
 * microphone track with the `noiseSuppression` capture constraint toggled. It is
 * self-only — there is no path here to change another participant's audio.
 * Mocked in tests; never reached when serverUrl is null (no live SFU). Returns
 * the local audio enabled state so callers can confirm audio still functions.
 */
export async function setNoiseSuppression(room: Room, enabled: boolean): Promise<void> {
  await room.localParticipant.setMicrophoneEnabled(true, { noiseSuppression: enabled });
}

/**
 * T055 — start a local screen-share capture (US1). Opens the browser
 * `getDisplayMedia` picker (screen / window / tab) and publishes the chosen
 * source as a screen-share track DISTINCT from the camera. Returns the content
 * type the browser reported (the `displaySurface` of the captured track) so the
 * control plane can record what kind of source was shared. Mocked at this module
 * boundary in tests (no real screen capture); never reached when serverUrl is
 * null (no live SFU — the caller mocks the share).
 *
 * If the user cancels the picker or denies the capture permission the SDK rejects;
 * the caller treats that as "no share started" (a client-side condition, never an
 * authorization denial — Edge Cases).
 */
export async function startScreenShare(room: Room): Promise<ShareContentType> {
  const publication = await room.localParticipant.setScreenShareEnabled(true, {
    video: true,
    audio: false,
  });
  const settings = publication?.track?.mediaStreamTrack.getSettings();
  return mapDisplaySurface(settings?.displaySurface);
}

/** Stop and unpublish the local screen-share track (US1). Mocked in tests. */
export async function stopScreenShare(room: Room): Promise<void> {
  await room.localParticipant.setScreenShareEnabled(false);
}

/**
 * The active REMOTE screen-share track in the room, if any (US1 delivery — the
 * presenter's shared content as seen by a viewer, distinct from their camera).
 * Returns null when no remote participant is sharing. Mocked in tests.
 */
export function getRemoteShareTrackId(room: Room): string | null {
  for (const participant of room.remoteParticipants.values()) {
    const pub = participant.getTrackPublication(Track.Source.ScreenShare);
    if (pub?.trackSid !== undefined) return pub.trackSid;
  }
  return null;
}

/** Map a W3C `displaySurface` to the wire content type. Tab/browser → TAB. */
function mapDisplaySurface(surface: string | undefined): ShareContentType {
  switch (surface) {
    case 'window':
      return 'WINDOW';
    case 'browser':
      return 'TAB';
    case 'monitor':
    default:
      return 'SCREEN';
  }
}
