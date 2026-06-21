import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { getStoredGuestToken } from '../../hooks/use-guest';
import {
  type EnumeratedDevices,
  enumerateDevices,
  getPreviewStream,
  getStoredDeviceChoice,
  type MediaDeviceChoice,
  stopStream,
  storeDeviceChoice,
} from '../../lib/media-devices';

/**
 * T042 — pre-join device test (US1, FR-008..FR-012). Enumerate devices, preview
 * the selected camera, show a LIVE mic input-level meter (WebAudio analyser), a
 * speaker-test control, and camera/mic/speaker pickers; persist the selection
 * (localStorage) so it carries into the room. Camera is NOT mandatory — a
 * participant who declines/lacks a camera can still proceed (audio-only). All
 * client-only (no server state). WCAG 2.2 AA: keyboard-operable controls; the
 * level meter has a non-color textual cue (the percent value + an aria label).
 */
export function SessionPrejoinPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { meetingId } = useParams<{ meetingId: string }>();
  const [searchParams] = useSearchParams();
  const sessionToken = getStoredGuestToken() ?? searchParams.get('token');

  const [devices, setDevices] = useState<EnumeratedDevices>({
    cameras: [],
    microphones: [],
    speakers: [],
  });
  const [choice, setChoice] = useState<MediaDeviceChoice>(getStoredDeviceChoice());
  const [level, setLevel] = useState(0);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  // Enumerate devices once on mount.
  useEffect(() => {
    let cancelled = false;
    void enumerateDevices().then((d) => {
      if (!cancelled) setDevices(d);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // (Re)acquire the preview stream + mic level meter whenever the device choice
  // changes. The WebAudio analyser drives a live input-level indicator.
  useEffect(() => {
    let cancelled = false;
    stopStream(streamRef.current);
    streamRef.current = null;

    void getPreviewStream(
      { audioDeviceId: choice.audioDeviceId, videoDeviceId: choice.videoDeviceId },
      { audio: true, video: choice.videoDeviceId !== null || devices.cameras.length > 0 },
    )
      .then((stream) => {
        if (cancelled || stream === null) {
          if (stream === null) setPermissionDenied(true);
          return;
        }
        streamRef.current = stream;
        setPermissionDenied(false);
        if (videoRef.current !== null) videoRef.current.srcObject = stream;
        startLevelMeter(stream);
      })
      .catch(() => {
        if (!cancelled) setPermissionDenied(true);
      });

    return () => {
      cancelled = true;
      stopMeter();
      stopStream(streamRef.current);
      streamRef.current = null;
    };
    // Re-acquire the preview only when the selected camera/mic changes.
  }, [choice.audioDeviceId, choice.videoDeviceId, devices.cameras.length]);

  function startLevelMeter(stream: MediaStream): void {
    try {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor === undefined) return;
      const ctx = new AudioCtor();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = (): void => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (const v of data) sum += v;
        setLevel(Math.round((sum / data.length / 255) * 100));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* analyser unavailable (e.g. test env) — meter stays at 0 */
    }
  }

  function stopMeter(): void {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (audioCtxRef.current !== null) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
  }

  function update(partial: Partial<MediaDeviceChoice>): void {
    setChoice((prev) => {
      const next = { ...prev, ...partial };
      storeDeviceChoice(next);
      return next;
    });
  }

  function playSpeakerTest(): void {
    try {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor === undefined) return;
      const ctx = new AudioCtor();
      const osc = ctx.createOscillator();
      osc.frequency.value = 440;
      osc.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } catch {
      /* no-op in environments without WebAudio */
    }
  }

  function proceed(): void {
    storeDeviceChoice(choice);
    const query = sessionToken !== null ? `?token=${encodeURIComponent(sessionToken)}` : '';
    void navigate(`/session/${meetingId ?? ''}${query}`);
  }

  const hasCamera = choice.videoDeviceId !== null || devices.cameras.length > 0;

  return (
    <main>
      <h1>{t('session.prejoin.title')}</h1>
      <p>{t('session.prejoin.subtitle')}</p>

      {permissionDenied ? <p role="alert">{t('session.prejoin.permissionNeeded')}</p> : null}

      <section aria-label={t('session.prejoin.cameraPreview')}>
        {hasCamera ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label={t('session.prejoin.cameraPreview')}
          />
        ) : (
          <p>{t('session.prejoin.noCamera')}</p>
        )}
      </section>

      <section>
        <label htmlFor="mic-level">{t('session.prejoin.micLevel')}</label>
        <progress
          id="mic-level"
          max={100}
          value={level}
          aria-label={t('session.prejoin.micLevelValue', { percent: level })}
        />
        <span>{t('session.prejoin.micLevelValue', { percent: level })}</span>
        <button type="button" onClick={playSpeakerTest}>
          {t('session.prejoin.speakerTest')}
        </button>
      </section>

      <section>
        <label htmlFor="camera-select">{t('session.prejoin.cameraSelect')}</label>
        <select
          id="camera-select"
          value={choice.videoDeviceId ?? ''}
          onChange={(e) => update({ videoDeviceId: e.target.value === '' ? null : e.target.value })}
        >
          <option value="">{t('session.prejoin.noDevice')}</option>
          {devices.cameras.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || d.deviceId}
            </option>
          ))}
        </select>

        <label htmlFor="mic-select">{t('session.prejoin.micSelect')}</label>
        <select
          id="mic-select"
          value={choice.audioDeviceId ?? ''}
          onChange={(e) => update({ audioDeviceId: e.target.value === '' ? null : e.target.value })}
        >
          <option value="">{t('session.prejoin.noDevice')}</option>
          {devices.microphones.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || d.deviceId}
            </option>
          ))}
        </select>

        <label htmlFor="speaker-select">{t('session.prejoin.speakerSelect')}</label>
        <select
          id="speaker-select"
          value={choice.speakerDeviceId ?? ''}
          onChange={(e) =>
            update({ speakerDeviceId: e.target.value === '' ? null : e.target.value })
          }
        >
          <option value="">{t('session.prejoin.noDevice')}</option>
          {devices.speakers.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || d.deviceId}
            </option>
          ))}
        </select>
      </section>

      <button type="button" onClick={proceed}>
        {hasCamera ? t('session.prejoin.join') : t('session.prejoin.joinAudioOnly')}
      </button>
    </main>
  );
}
