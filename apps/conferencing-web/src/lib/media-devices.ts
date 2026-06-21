/**
 * T040/T042 — device enumeration/selection + persisted choice (R11). A thin,
 * MOCKABLE wrapper over `navigator.mediaDevices` so the pre-join device test and
 * the room can preview/select camera/mic/speaker without a live media server.
 * The selection persists in localStorage so it carries into the room. Tests mock
 * this module + the WebAudio level meter at the boundary (no real media).
 */

export interface MediaDeviceChoice {
  audioDeviceId: string | null;
  videoDeviceId: string | null;
  speakerDeviceId: string | null;
}

export interface EnumeratedDevices {
  cameras: MediaDeviceInfo[];
  microphones: MediaDeviceInfo[];
  speakers: MediaDeviceInfo[];
}

const STORAGE_KEY = 'videomeet.media-devices';

const EMPTY: MediaDeviceChoice = {
  audioDeviceId: null,
  videoDeviceId: null,
  speakerDeviceId: null,
};

/** Read the persisted device choice (returns empty when none / unavailable). */
export function getStoredDeviceChoice(): MediaDeviceChoice {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<MediaDeviceChoice>;
    return {
      audioDeviceId: parsed.audioDeviceId ?? null,
      videoDeviceId: parsed.videoDeviceId ?? null,
      speakerDeviceId: parsed.speakerDeviceId ?? null,
    };
  } catch {
    return { ...EMPTY };
  }
}

/** Persist the device choice so it carries into the room. */
export function storeDeviceChoice(choice: MediaDeviceChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
  } catch {
    /* storage unavailable — selection is in-memory only this session */
  }
}

/** Enumerate available input/output devices (requires prior permission grant). */
export async function enumerateDevices(): Promise<EnumeratedDevices> {
  if (
    typeof navigator === 'undefined' ||
    navigator.mediaDevices === undefined ||
    navigator.mediaDevices.enumerateDevices === undefined
  ) {
    return { cameras: [], microphones: [], speakers: [] };
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    cameras: devices.filter((d) => d.kind === 'videoinput'),
    microphones: devices.filter((d) => d.kind === 'audioinput'),
    speakers: devices.filter((d) => d.kind === 'audiooutput'),
  };
}

/** Request a preview stream for the selected camera/mic (mocked in tests). */
export async function getPreviewStream(
  choice: { audioDeviceId: string | null; videoDeviceId: string | null },
  options: { audio: boolean; video: boolean },
): Promise<MediaStream | null> {
  if (
    typeof navigator === 'undefined' ||
    navigator.mediaDevices === undefined ||
    navigator.mediaDevices.getUserMedia === undefined
  ) {
    return null;
  }
  const constraints: MediaStreamConstraints = {
    audio: options.audio
      ? choice.audioDeviceId !== null
        ? { deviceId: { exact: choice.audioDeviceId } }
        : true
      : false,
    video: options.video
      ? choice.videoDeviceId !== null
        ? { deviceId: { exact: choice.videoDeviceId } }
        : true
      : false,
  };
  return navigator.mediaDevices.getUserMedia(constraints);
}

/** Stop all tracks on a preview stream. */
export function stopStream(stream: MediaStream | null): void {
  if (stream === null) return;
  for (const track of stream.getTracks()) track.stop();
}
