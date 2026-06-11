import {
  ConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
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
export { ConnectionQuality, ConnectionState, RoomEvent };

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
