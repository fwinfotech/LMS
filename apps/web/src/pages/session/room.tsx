import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { getStoredGuestToken } from '../../hooks/use-guest';
import { apiErrorCode } from '../../lib/api-error';
import { getStoredDeviceChoice } from '../../lib/media-devices';
import { useMintMediaToken, type MediaTokenResponseDto } from '../../hooks/use-media-token';
import {
  useConfirmConnect,
  useLeaveSession,
  useSessionRoom,
  useSetRoomMode,
  useUpdateSelf,
  type MediaRoomMode,
  type RosterEntryDto,
} from '../../hooks/use-session-room';
import { useSessionSocket } from '../../hooks/use-session-socket';
import { useLiveKitRoom } from '../../hooks/use-livekit-room';

const ROOM_MODES: MediaRoomMode[] = [
  'CONSULTATION',
  'CLASS',
  'PRIVATE',
  'OBSERVATION',
  'LOW_BANDWIDTH',
];

type Layout = 'grid' | 'speaker';
const LAYOUT_KEY = 'videomeet.session-layout';

/**
 * T043/T050/T057/T060/T067/T072 — the live room (US1/US2/US3/US4/US5/US7). On
 * mount it mints a media token, confirms connect (CONNECTING→CONNECTED), and
 * renders the authoritative roster + mode from the control plane. The media plane
 * is driven by `use-livekit-room` (mocked in tests); when serverUrl is null it
 * shows a "media plane unavailable" notice and renders the control-plane roster.
 * Self-control (mute/camera/noise), resilience (quality/audio-first/reconnect),
 * per-viewer layout, and the host mode picker are layered here. WCAG 2.2 AA:
 * keyboard-operable controls, non-color cues, ARIA live regions for roster/mode.
 */
export function SessionRoomPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { meetingId } = useParams<{ meetingId: string }>();
  const [searchParams] = useSearchParams();
  const sessionToken = getStoredGuestToken() ?? searchParams.get('token');
  const mid = meetingId ?? '';

  const mint = useMintMediaToken();
  const [credential, setCredential] = useState<MediaTokenResponseDto | null>(null);
  const connect = useConfirmConnect(mid);
  const room = useSessionRoom(sessionToken, mid, { enabled: credential !== null });
  const updateSelf = useUpdateSelf(mid);
  const setMode = useSetRoomMode(mid);
  const leave = useLeaveSession(mid);
  useSessionSocket({ meetingId: mid, token: sessionToken });

  const devices = getStoredDeviceChoice();
  const media = useLiveKitRoom({
    serverUrl: credential?.serverUrl ?? null,
    token: credential?.mediaToken ?? null,
    audioDeviceId: devices.audioDeviceId,
    videoDeviceId: devices.videoDeviceId,
  });

  const [layout, setLayout] = useState<Layout>(
    () => (localStorage.getItem(LAYOUT_KEY) as Layout | null) ?? 'grid',
  );
  const [micMuted, setMicMuted] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  const [noiseSuppression, setNoiseSuppression] = useState(false);
  // True once the participant has tried the noise toggle, so the "unavailable"
  // notice only appears after an actual attempt (not preemptively in dev).
  const [noiseAttempted, setNoiseAttempted] = useState(false);
  const started = useRef(false);

  // Mint once on mount, then confirm connect (immediately when serverUrl is null;
  // the control plane is authoritative for the broadcast state).
  useEffect(() => {
    if (started.current || sessionToken === null || sessionToken === '') return;
    started.current = true;
    mint.mutate(sessionToken, {
      onSuccess: (cred) => {
        setCredential(cred);
        connect.mutate({ sessionToken });
      },
    });
    // Mint + connect run once per mount (guarded by `started`).
  }, [sessionToken]);

  // A 403 NOT_ADMITTED routes back to the lobby waiting view (003's authority).
  const mintCode = apiErrorCode(mint.error);
  useEffect(() => {
    if (mintCode === 'NOT_ADMITTED') {
      const query = sessionToken !== null ? `?token=${encodeURIComponent(sessionToken)}` : '';
      void navigate(`/lobby/waiting${query}`);
    }
  }, [mintCode, navigate, sessionToken]);

  function chooseLayout(next: Layout): void {
    setLayout(next);
    localStorage.setItem(LAYOUT_KEY, next);
  }

  function toggleMute(): void {
    if (sessionToken === null) return;
    const next = !micMuted;
    setMicMuted(next);
    updateSelf.mutate({ sessionToken, micMuted: next });
  }

  function toggleCamera(): void {
    if (sessionToken === null) return;
    const next = !cameraOn;
    setCameraOn(next);
    updateSelf.mutate({ sessionToken, cameraOn: next });
  }

  function toggleNoise(): void {
    if (sessionToken === null) return;
    const next = !noiseSuppression;
    setNoiseSuppression(next);
    setNoiseAttempted(true);
    // Apply the outgoing-audio filter at the media boundary (US7-AS1/AS2) AND
    // persist the preference for the session (US7-AS3). The filter call never
    // throws — it flips media.noiseSuppressionAvailable when it cannot apply.
    void media.applyNoiseSuppression(next);
    updateSelf.mutate({ sessionToken, noiseSuppression: next });
  }

  function changeMode(mode: MediaRoomMode): void {
    if (sessionToken === null) return;
    setMode.mutate({ sessionToken, mode });
  }

  if (sessionToken === null || sessionToken === '') {
    return (
      <main>
        <h1>{t('session.room.title')}</h1>
        <p role="alert">{t('session.room.notAdmitted')}</p>
      </main>
    );
  }

  if (mintCode === 'NOT_ADMITTED') {
    return (
      <main>
        <h1>{t('session.room.title')}</h1>
        <p role="alert" aria-live="assertive">{t('session.room.notAdmitted')}</p>
      </main>
    );
  }

  const data = room.data;
  const selfRole = data?.selfRole ?? 'PARTICIPANT';
  const isHost = selfRole === 'HOST';
  const roster = data?.roster ?? [];

  return (
    <main>
      <h1>{t('session.room.title')}</h1>

      {/* Connection-quality indicator with a non-color textual cue (FR-013). */}
      <p role="status" aria-live="polite">
        {t('session.quality.label')}: {t(`session.quality.${media.quality}`)}
      </p>

      {/* Resilience banners (FR-015/FR-017/FR-018). */}
      {media.audioFirst ? (
        <p role="status" aria-live="polite">{t('session.resilience.audioFirst')}</p>
      ) : null}
      {media.lifecycle === 'reconnecting' ? (
        <p role="status" aria-live="polite">{t('session.resilience.reconnecting')}</p>
      ) : null}
      {media.lifecycle === 'disconnected' ? (
        <div role="alert" aria-live="assertive">
          <p>{t('session.resilience.disconnected')}</p>
          <button type="button" onClick={() => navigate(0)}>
            {t('session.resilience.rejoin')}
          </button>
        </div>
      ) : null}

      {/* Media plane unavailable in dev/test — render from the control plane. */}
      {media.lifecycle === 'unavailable' ? (
        <p role="status">{t('session.room.mediaUnavailable')}</p>
      ) : null}

      {/* Active room mode (FR-021). */}
      <p role="status" aria-live="polite">
        {t('session.mode.label')}: {t(`session.mode.${data?.mode ?? 'CONSULTATION'}`)}
      </p>

      {/* Host-only mode picker (hidden for non-hosts; server still authorizes). */}
      {isHost ? (
        <section aria-label={t('session.mode.label')}>
          <label htmlFor="mode-picker">{t('session.mode.picker')}</label>
          <select
            id="mode-picker"
            value={data?.mode ?? 'CONSULTATION'}
            onChange={(e) => changeMode(e.target.value as MediaRoomMode)}
          >
            {ROOM_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`session.mode.${m}`)}
              </option>
            ))}
          </select>
          {apiErrorCode(setMode.error) === 'PERMISSION_DENIED' ? (
            <p role="alert">{t('session.mode.denied')}</p>
          ) : null}
        </section>
      ) : null}

      {/* Self controls (US2/US7) — self-only; there is no control to mute another. */}
      <section aria-label={t('session.room.label')}>
        <button type="button" aria-pressed={micMuted} onClick={toggleMute}>
          {micMuted ? t('session.controls.unmute') : t('session.controls.mute')}
        </button>
        <button type="button" aria-pressed={cameraOn} onClick={toggleCamera}>
          {cameraOn ? t('session.controls.cameraOff') : t('session.controls.cameraOn')}
        </button>
        <button type="button" aria-pressed={noiseSuppression} onClick={toggleNoise}>
          {noiseSuppression
            ? t('session.controls.noiseSuppressionOff')
            : t('session.controls.noiseSuppressionOn')}
        </button>
        {/* US7 Edge Case: filter could not be applied — informed, audio still works. */}
        {noiseAttempted && !media.noiseSuppressionAvailable ? (
          <p role="status" aria-live="polite">{t('session.controls.noiseUnavailable')}</p>
        ) : null}
        {/* Per-viewer layout switch (US5) — affects only this viewer. */}
        <button type="button" aria-pressed={layout === 'grid'} onClick={() => chooseLayout('grid')}>
          {t('session.controls.layoutGrid')}
        </button>
        <button type="button" aria-pressed={layout === 'speaker'} onClick={() => chooseLayout('speaker')}>
          {t('session.controls.layoutSpeaker')}
        </button>
      </section>

      {/* The roster (FR-027) — authoritative from the control plane. */}
      <section aria-label={t('session.room.rosterHeading', { n: roster.length })}>
        <h2>{t('session.room.rosterHeading', { n: roster.length })}</h2>
        <ul aria-live="polite" data-layout={layout} data-active-speaker={media.activeSpeaker ?? ''}>
          {roster.map((entry) => (
            <RosterTile key={entry.participantId} entry={entry} />
          ))}
        </ul>
      </section>

      <button
        type="button"
        onClick={() => {
          leave.mutate(sessionToken);
          void navigate('/');
        }}
      >
        {t('session.room.leave')}
      </button>
    </main>
  );
}

/** One roster tile with non-color mute/camera cues (WCAG 2.2 AA). */
function RosterTile({ entry }: { entry: RosterEntryDto }) {
  const { t } = useTranslation();
  return (
    <li data-participant-id={entry.participantId}>
      <span>{entry.displayName}</span>
      <span>{t(`session.room.role.${entry.role}`)}</span>
      <span aria-label={entry.micMuted ? t('session.room.muted') : t('session.room.unmuted')}>
        {entry.micMuted ? '🔇 ' + t('session.room.muted') : '🎤 ' + t('session.room.unmuted')}
      </span>
      <span aria-label={entry.cameraOn ? t('session.room.cameraOnLabel') : t('session.room.cameraOffLabel')}>
        {entry.cameraOn ? t('session.room.cameraOnLabel') : t('session.room.cameraOffLabel')}
      </span>
      {entry.listenOnly ? <span>{t('session.room.listenOnly')}</span> : null}
    </li>
  );
}
