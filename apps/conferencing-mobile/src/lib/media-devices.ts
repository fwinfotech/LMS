/**
 * Client-only media-device preference store for the mobile pre-join device check
 * (feature 004, US1 — mirrors apps/web's `lib/media-devices` selection seam). On
 * web the choice persists to localStorage; React Native has no DOM storage, so
 * the per-session choice lives in a process-lifetime in-memory value here, behind
 * the same seam a later batch can back with the platform store. The choice is
 * read at media connect time (passed to `useMediaRoom`) so the selection carries
 * from the pre-join screen into the room.
 *
 * Enumerating real devices / previewing a camera / metering the mic is a native
 * concern (it needs the device + permissions) that cannot run on this JS host, so
 * the pre-join screen renders the selection + a textual readiness check; the live
 * preview/meter is exercised on a capable host behind the media boundary.
 */

export interface MediaDeviceChoice {
  audioDeviceId: string | null;
  videoDeviceId: string | null;
  speakerDeviceId: string | null;
  /** The participant chose to join without a camera (audio-only). Camera is
   * never mandatory (FR — a participant lacking/declining a camera can proceed). */
  cameraDisabled: boolean;
}

const DEFAULT_CHOICE: MediaDeviceChoice = {
  audioDeviceId: null,
  videoDeviceId: null,
  speakerDeviceId: null,
  cameraDisabled: false,
};

let choice: MediaDeviceChoice = { ...DEFAULT_CHOICE };

export function getStoredDeviceChoice(): MediaDeviceChoice {
  return { ...choice };
}

export function storeDeviceChoice(next: Partial<MediaDeviceChoice>): void {
  choice = { ...choice, ...next };
}

export function clearDeviceChoice(): void {
  choice = { ...DEFAULT_CHOICE };
}
