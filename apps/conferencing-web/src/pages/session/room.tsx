import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { BrandThemeProvider } from '../../components/brand-theme-provider';
import { usePublicBranding } from '../../hooks/use-branding';
import { useRequiredConsent } from '../../hooks/use-consent';
import { getStoredGuestToken } from '../../hooks/use-guest';
import { SHARE_PIN_SENTINEL, useLiveKitRoom } from '../../hooks/use-livekit-room';
import { type MediaTokenResponseDto, useMintMediaToken } from '../../hooks/use-media-token';
import {
  type PendingShareRequestDto,
  type SharePermissionMode,
  type ShareStateDto,
  useCancelShareRequest,
  useDecideShareRequest,
  useGrantSharePermission,
  useRequestShare,
  useRevokeSharePermission,
  useSetSharePolicy,
  useSetSpotlight,
  useShareState,
  useStartShare,
  useStopShare,
} from '../../hooks/use-screen-share';
import {
  type MediaRoomMode,
  type RosterEntryDto,
  useConfirmConnect,
  useLeaveSession,
  useSessionRoom,
  useSetRoomMode,
  useUpdateSelf,
} from '../../hooks/use-session-room';
import { useSessionSocket } from '../../hooks/use-session-socket';
import { apiErrorCode } from '../../lib/api-error';
import { getStoredDeviceChoice } from '../../lib/media-devices';
import { BreakoutBanner } from './breakout-banner';
import { BreakoutPanel } from './breakout-panel';
import { ChatPanel } from './chat-panel';
import { ConsentDialog } from './consent-dialog';
import { ConsentWithdraw } from './consent-withdraw';
import { FilesPanel } from './files-panel';
import { RecordingControls } from './recording-controls';
import { RecordingIndicator } from './recording-indicator';
import { RequiredStepsChecklist } from './required-steps-checklist';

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

  // Themed in-call chrome (feature 017, FR-002/FR-009/SC-001) — the SAME branding
  // resolve as the join page (no token drift). When the org has no branding (or the
  // token does not resolve), the safe-default tokens apply (FR-017). Branding only
  // restyles the chrome; the 004 media flow is unchanged.
  const branding = usePublicBranding(sessionToken);
  const brandTokens = branding.data?.appliedTheme.tokens ?? null;

  const mint = useMintMediaToken();
  const [credential, setCredential] = useState<MediaTokenResponseDto | null>(null);
  // Consent gate (feature 012, US1): the required-consent determination for this
  // person — a UI pre-check. The dialog blocks the join only when consent
  // POSITIVELY reports `allSatisfied:false`; while the check is loading/errored we
  // proceed and rely on the server gate (mintToken → 403 CONSENT_REQUIRED) as the
  // non-bypassable backstop, which re-opens the dialog. So a no-consent meeting and
  // any environment without the consent surface are never spuriously gated.
  const consent = useRequiredConsent(sessionToken, mid);
  const consentBlocked = consent.data?.allSatisfied === false;
  const consentSatisfied = !consentBlocked;
  const connect = useConfirmConnect(mid);
  const room = useSessionRoom(sessionToken, mid, { enabled: credential !== null });
  const updateSelf = useUpdateSelf(mid);
  const setMode = useSetRoomMode(mid);
  const leave = useLeaveSession(mid);
  useSessionSocket({ meetingId: mid, token: sessionToken });

  const share = useShareState(sessionToken, mid, { enabled: credential !== null });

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

  // Mint once consent is satisfied, then confirm connect (immediately when
  // serverUrl is null; the control plane is authoritative for the broadcast
  // state). The mint is deferred until `consentSatisfied` so a required-consent
  // meeting shows the pre-join dialog first; the server gate is the backstop.
  useEffect(() => {
    if (started.current || sessionToken === null || sessionToken === '') return;
    if (!consentSatisfied) return;
    started.current = true;
    mint.mutate(sessionToken, {
      onSuccess: (cred) => {
        setCredential(cred);
        connect.mutate({ sessionToken });
      },
    });
    // Mint + connect run once per mount (guarded by `started`), after consent.
  }, [sessionToken, consentSatisfied]);

  // A 403 NOT_ADMITTED routes back to the lobby waiting view (003's authority).
  const mintCode = apiErrorCode(mint.error);
  useEffect(() => {
    if (mintCode === 'NOT_ADMITTED') {
      const query = sessionToken !== null ? `?token=${encodeURIComponent(sessionToken)}` : '';
      void navigate(`/lobby/waiting${query}`);
    }
  }, [mintCode, navigate, sessionToken]);

  // The server gate is the backstop: if mintToken denies a credential with 403
  // CONSENT_REQUIRED (the UI was bypassed or consent went stale), re-open the
  // dialog by re-reading the required-consent determination and allowing a retry.
  useEffect(() => {
    if (mintCode === 'CONSENT_REQUIRED') {
      started.current = false;
      void consent.refetch();
    }
    // Re-run only when the mint error code changes.
  }, [mintCode]);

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
      <BrandThemeProvider tokens={brandTokens}>
        <main>
          <h1>{t('session.room.title')}</h1>
          <p role="alert">{t('session.room.notAdmitted')}</p>
        </main>
      </BrandThemeProvider>
    );
  }

  if (mintCode === 'NOT_ADMITTED') {
    return (
      <BrandThemeProvider tokens={brandTokens}>
        <main>
          <h1>{t('session.room.title')}</h1>
          <p role="alert" aria-live="assertive">
            {t('session.room.notAdmitted')}
          </p>
        </main>
      </BrandThemeProvider>
    );
  }

  // Consent gate (feature 012, US1): while required consent is outstanding (or the
  // server gate denied the credential with CONSENT_REQUIRED), block on the
  // non-dismissable pre-join consent dialog before any media is requested.
  if (consentBlocked && credential === null) {
    return (
      <BrandThemeProvider tokens={brandTokens}>
        <main>
          <h1>{t('session.room.title')}</h1>
          <ConsentDialog
            meetingId={mid}
            sessionToken={sessionToken}
            onAllSatisfied={() => void consent.refetch()}
          />
        </main>
      </BrandThemeProvider>
    );
  }

  const data = room.data;
  const selfRole = data?.selfRole ?? 'PARTICIPANT';
  const isHost = selfRole === 'HOST';
  const roster = data?.roster ?? [];

  return (
    <BrandThemeProvider tokens={brandTokens}>
      <main>
        <h1>{t('session.room.title')}</h1>

        {/* Connection-quality indicator with a non-color textual cue (FR-013). */}
        <p role="status" aria-live="polite">
          {t('session.quality.label')}: {t(`session.quality.${media.quality}`)}
        </p>

        {/* Resilience banners (FR-015/FR-017/FR-018). */}
        {media.audioFirst ? (
          <p role="status" aria-live="polite">
            {t('session.resilience.audioFirst')}
          </p>
        ) : null}
        {media.lifecycle === 'reconnecting' ? (
          <p role="status" aria-live="polite">
            {t('session.resilience.reconnecting')}
          </p>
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

        {/* Recording indicator (feature 008, US1/US2) — ALWAYS visible to EVERY
          participant whenever the room is being recorded (no silent capture); a
          non-color cue + an aria-live announcement (WCAG 2.2 AA). */}
        <RecordingIndicator
          meetingId={mid}
          sessionToken={sessionToken}
          enabled={credential !== null}
        />

        {/* Self controls (US2/US7) — self-only; there is no control to mute another. */}
        <section aria-label={t('session.room.label')}>
          {/* Host-only record toggle + consent-prompt flow (feature 008, US1/US2). */}
          <RecordingControls
            meetingId={mid}
            sessionToken={sessionToken}
            canRecord={isHost}
            enabled={credential !== null}
          />
          {/* Template required-step checklist (feature 011, US2) — host/staff satisfy;
            hard-enforced + audited server-side. Absent for no-template meetings. */}
          <RequiredStepsChecklist
            meetingId={mid}
            sessionToken={sessionToken}
            canManage={isHost}
            enabled={credential !== null}
          />
          {/* In-session consent withdrawal (feature 012, US4, DPDP) — the subject may
            withdraw consent for any policy they have accepted; it applies going
            forward (the prior acceptance is retained) and blocks new gated actions. */}
          <ConsentWithdraw meetingId={mid} sessionToken={sessionToken} />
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
            <p role="status" aria-live="polite">
              {t('session.controls.noiseUnavailable')}
            </p>
          ) : null}
          {/* Per-viewer layout switch (US5) — affects only this viewer. */}
          <button
            type="button"
            aria-pressed={layout === 'grid'}
            onClick={() => chooseLayout('grid')}
          >
            {t('session.controls.layoutGrid')}
          </button>
          <button
            type="button"
            aria-pressed={layout === 'speaker'}
            onClick={() => chooseLayout('speaker')}
          >
            {t('session.controls.layoutSpeaker')}
          </button>
        </section>

        {/* Screen sharing & visual collaboration (US1–US5). */}
        <ScreenSharePanel
          meetingId={mid}
          sessionToken={sessionToken}
          isHost={isHost}
          shareState={share.data}
          media={media}
        />

        {/* Chat & message history (feature 006, US1–US7). */}
        <ChatPanel meetingId={mid} sessionToken={sessionToken} enabled={credential !== null} />

        {/* Files & document workflow (feature 010, US1/US2). The upload control shows
          for hosts (default-deny — the server re-checks); the role-gated list +
          preview/download render for everyone (only the files they may see). */}
        <FilesPanel
          meetingId={mid}
          sessionToken={sessionToken}
          canUpload={isHost}
          enabled={credential !== null}
        />

        {/* Breakout rooms & session segmentation (feature 007, US1–US8). The host
          panel (create/assign/move/auto-assign/return-all/timer/observe/inherited
          policy) renders for hosts; the participant banner (which breakout, roster,
          countdown, move/return announcements) renders for everyone and drives the
          media room switch on a move/return. */}
        {isHost ? (
          <BreakoutPanel
            meetingId={mid}
            sessionToken={sessionToken}
            roster={roster}
            enabled={credential !== null}
          />
        ) : null}
        <BreakoutBanner
          meetingId={mid}
          sessionToken={sessionToken}
          room={media.room}
          enabled={credential !== null}
        />

        {/* The roster (FR-027) — authoritative from the control plane. */}
        <section aria-label={t('session.room.rosterHeading', { n: roster.length })}>
          <h2>{t('session.room.rosterHeading', { n: roster.length })}</h2>
          <ul
            aria-live="polite"
            data-layout={layout}
            data-active-speaker={media.activeSpeaker ?? ''}
          >
            {roster.map((entry) => (
              <RosterTile
                key={entry.participantId}
                entry={entry}
                isHost={isHost}
                meetingId={mid}
                sessionToken={sessionToken}
                pinnedTrackId={media.pinnedTrackId}
                onPin={() => media.pinTrack(entry.participantId)}
                onUnpin={media.clearPin}
              />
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
    </BrandThemeProvider>
  );
}

/** One roster tile with non-color mute/camera cues (WCAG 2.2 AA). Hosts get a
 * per-participant share grant/revoke affordance (US2); every viewer gets a
 * personal pin/unpin on the tile (US5, client-only). */
function RosterTile({
  entry,
  isHost,
  meetingId,
  sessionToken,
  pinnedTrackId,
  onPin,
  onUnpin,
}: {
  entry: RosterEntryDto;
  isHost: boolean;
  meetingId: string;
  sessionToken: string | null;
  pinnedTrackId: string | null;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const { t } = useTranslation();
  const grant = useGrantSharePermission(meetingId);
  const revoke = useRevokeSharePermission(meetingId);
  const pinned = pinnedTrackId === entry.participantId;
  return (
    <li data-participant-id={entry.participantId}>
      <span>{entry.displayName}</span>
      <span>{t(`session.room.role.${entry.role}`)}</span>
      <span aria-label={entry.micMuted ? t('session.room.muted') : t('session.room.unmuted')}>
        {entry.micMuted ? '🔇 ' + t('session.room.muted') : '🎤 ' + t('session.room.unmuted')}
      </span>
      <span
        aria-label={
          entry.cameraOn ? t('session.room.cameraOnLabel') : t('session.room.cameraOffLabel')
        }
      >
        {entry.cameraOn ? t('session.room.cameraOnLabel') : t('session.room.cameraOffLabel')}
      </span>
      {entry.listenOnly ? <span>{t('session.room.listenOnly')}</span> : null}
      {/* Per-viewer pin (US5) — personal, no network request, no audit. */}
      <button type="button" aria-pressed={pinned} onClick={() => (pinned ? onUnpin() : onPin())}>
        {pinned ? t('session.share.unpin') : t('session.share.pin')}
      </button>
      {/* Host grant/revoke a specific participant (US2). Non-hosts never see it. */}
      {isHost && entry.role !== 'HOST' && sessionToken !== null ? (
        <>
          <button
            type="button"
            onClick={() => grant.mutate({ sessionToken, participantId: entry.participantId })}
          >
            {t('session.share.grant')}
          </button>
          <button
            type="button"
            onClick={() => revoke.mutate({ sessionToken, participantId: entry.participantId })}
          >
            {t('session.share.revoke')}
          </button>
        </>
      ) : null}
    </li>
  );
}

const SHARE_POLICY_MODES: SharePermissionMode[] = [
  'HOST_ONLY',
  'EXPLICIT_GRANT',
  'ALL_PARTICIPANTS',
];

/**
 * T058–T065 — the consolidated screen-share surface (US1–US5). Server-authoritative
 * share state drives every affordance; the control plane re-checks on each write
 * (default-deny). The media plane (capture + publish) is `use-livekit-room`, mocked
 * in tests. WCAG 2.2 AA: keyboard-operable controls, non-color cues ("is sharing /
 * is spotlighted / pinned" carry icon + text), and an ARIA live region announces
 * the active share + spotlight changes to assistive technology.
 */
function ScreenSharePanel({
  meetingId,
  sessionToken,
  isHost,
  shareState,
  media,
}: {
  meetingId: string;
  sessionToken: string | null;
  isHost: boolean;
  shareState: ShareStateDto | undefined;
  media: ReturnType<typeof useLiveKitRoom>;
}) {
  const { t } = useTranslation();
  const startShare = useStartShare(meetingId);
  const stopShare = useStopShare(meetingId);
  const setPolicy = useSetSharePolicy(meetingId);
  const requestShare = useRequestShare(meetingId);
  const decideRequest = useDecideShareRequest(meetingId);
  const cancelRequest = useCancelShareRequest(meetingId);
  const setSpotlight = useSetSpotlight(meetingId);
  // Track this viewer's own pending request id so it can be cancelled (US3-AS4).
  const [ownRequestId, setOwnRequestId] = useState<string | null>(null);

  if (sessionToken === null) return null;

  const active = shareState?.activeShare ?? null;
  const canShare = shareState?.canShare ?? false;
  const isSharing = active !== null;
  const pendingRequests = shareState?.pendingRequests ?? [];
  const spotlit = shareState?.spotlightParticipantId ?? null;
  // A non-host who cannot share sees the request-to-share affordance instead
  // (also the landing spot when a start is refused 403 — FR-005/errors.md).
  const startDenied = apiErrorCode(startShare.error) === 'SHARE_NOT_PERMITTED';
  const showRequestAffordance = !isHost && !canShare;

  async function onStartShare(): Promise<void> {
    if (sessionToken === null) return;
    // Open the browser picker (screen / window / tab) FIRST; a cancelled picker /
    // denied capture is a client condition — we never call start (Edge Cases).
    let contentType: 'SCREEN' | 'WINDOW' | 'TAB' | null;
    try {
      contentType = await media.publishShare();
    } catch {
      return; // picker cancelled / capture denied — no share started.
    }
    startShare.mutate(
      { sessionToken, contentType: contentType ?? 'SCREEN' },
      {
        // If the control plane refused (default-deny / contention), unpublish the
        // local capture so the room is not left with a phantom local track.
        onError: () => {
          void media.unpublishShare();
        },
      },
    );
  }

  function onStopShare(): void {
    if (sessionToken === null) return;
    void media.unpublishShare();
    stopShare.mutate({ sessionToken });
  }

  function onHostStop(shareEventId: string): void {
    if (sessionToken === null) return;
    stopShare.mutate({ sessionToken, shareEventId });
  }

  return (
    <section aria-label={t('session.share.label')}>
      <h2>{t('session.share.label')}</h2>

      {/* Media plane unavailable (dev/test, serverUrl null) — controls are real,
          the share track is mocked. */}
      {media.lifecycle === 'unavailable' ? (
        <p role="status">{t('session.share.mediaUnavailable')}</p>
      ) : null}

      {/* Authoritative active-share status with a non-color cue + ARIA live so a
          new presenter / spotlight is announced (FR-033/SC-013). */}
      <p role="status" aria-live="polite">
        {isSharing
          ? '🖥 ' +
            t('session.share.activeBy', {
              name: active.presenterDisplayName,
              type: t(`session.share.contentType.${active.contentType}`),
            })
          : t('session.share.none')}
      </p>
      {spotlit !== null ? (
        <p role="status" aria-live="polite">
          ⭐ {t('session.share.spotlightActive')}
        </p>
      ) : null}

      {/* US1 — start / stop the share. The Share control is enabled only when the
          server says the caller may share (default-deny); the server re-checks.
          A non-host presenter stops their OWN share here; a host uses host-stop
          (below) which can end any active share. */}
      {canShare && !isSharing ? (
        <button type="button" onClick={() => void onStartShare()}>
          {t('session.share.start')}
        </button>
      ) : null}
      {isSharing && canShare && !isHost ? (
        <button type="button" onClick={onStopShare}>
          {t('session.share.stop')}
        </button>
      ) : null}
      {apiErrorCode(startShare.error) === 'ANOTHER_PARTICIPANT_SHARING' ? (
        <p role="alert">{t('session.share.anotherSharing')}</p>
      ) : null}

      {/* US3 — request-to-share for an unauthorized participant. A 403 on start
          also routes here (errors.md). */}
      {showRequestAffordance ? (
        <div>
          {ownRequestId === null ? (
            <button
              type="button"
              onClick={() =>
                requestShare.mutate(
                  { sessionToken },
                  { onSuccess: (r) => setOwnRequestId(r.shareEventId) },
                )
              }
            >
              {t('session.share.request')}
            </button>
          ) : (
            <>
              <p role="status" aria-live="polite">
                {t('session.share.requestPending')}
              </p>
              <button
                type="button"
                onClick={() =>
                  cancelRequest.mutate(
                    { sessionToken, shareEventId: ownRequestId },
                    { onSuccess: () => setOwnRequestId(null) },
                  )
                }
              >
                {t('session.share.cancelRequest')}
              </button>
            </>
          )}
          {apiErrorCode(requestShare.error) === 'ALREADY_PERMITTED' ? (
            <p role="status">{t('session.share.alreadyPermitted')}</p>
          ) : null}
          {startDenied ? <p role="alert">{t('session.share.notPermitted')}</p> : null}
        </div>
      ) : null}

      {/* US2 — host general policy + host stop-any (host override wins). */}
      {isHost ? (
        <div>
          <label htmlFor="share-policy">{t('session.share.policyLabel')}</label>
          <select
            id="share-policy"
            value={shareState?.permissionMode ?? 'HOST_ONLY'}
            onChange={(e) =>
              setPolicy.mutate({
                sessionToken,
                permissionMode: e.target.value as SharePermissionMode,
              })
            }
          >
            {SHARE_POLICY_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`session.share.policy.${m}`)}
              </option>
            ))}
          </select>
          {isSharing ? (
            <button type="button" onClick={() => onHostStop(active.shareEventId)}>
              {t('session.share.hostStop')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* US4 — host presenter spotlight (host-authoritative, recorded). */}
      {isHost && isSharing ? (
        <div>
          {spotlit === active.presenterParticipantId ? (
            <button
              type="button"
              onClick={() => setSpotlight.mutate({ sessionToken, spotlightParticipantId: null })}
            >
              {t('session.share.unspotlight')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                setSpotlight.mutate({
                  sessionToken,
                  spotlightParticipantId: active.presenterParticipantId,
                })
              }
            >
              {t('session.share.spotlight')}
            </button>
          )}
          {apiErrorCode(setSpotlight.error) === 'SHARE_SPOTLIGHT_DENIED' ? (
            <p role="alert">{t('session.share.spotlightDenied')}</p>
          ) : null}
        </div>
      ) : null}

      {/* US3 — the host pending-requests list with per-request grant/deny. Empty
          on the wire for non-hosts (default-deny). Acting on one does not touch
          the others (independent per-row mutations). */}
      {isHost && pendingRequests.length > 0 ? (
        <div>
          <h3>{t('session.share.requestsHeading', { n: pendingRequests.length })}</h3>
          <ul aria-live="polite">
            {pendingRequests.map((req: PendingShareRequestDto) => (
              <li key={req.shareEventId} data-request-id={req.shareEventId}>
                <span>{req.requesterDisplayName}</span>
                <button
                  type="button"
                  onClick={() =>
                    decideRequest.mutate({
                      sessionToken,
                      shareEventId: req.shareEventId,
                      decision: 'GRANT',
                    })
                  }
                >
                  {t('session.share.grantRequest')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    decideRequest.mutate({
                      sessionToken,
                      shareEventId: req.shareEventId,
                      decision: 'DENY',
                    })
                  }
                >
                  {t('session.share.denyRequest')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* US5 — pin/unpin the shared content for THIS viewer only (client-only). A
          personal pin takes precedence over the room spotlight for this viewer. */}
      {isSharing ? (
        <button
          type="button"
          aria-pressed={media.pinnedTrackId === SHARE_PIN_SENTINEL}
          onClick={() =>
            media.pinnedTrackId === SHARE_PIN_SENTINEL
              ? media.clearPin()
              : media.pinTrack(SHARE_PIN_SENTINEL)
          }
        >
          {media.pinnedTrackId === SHARE_PIN_SENTINEL
            ? t('session.share.unpinContent')
            : t('session.share.pinContent')}
        </button>
      ) : null}
    </section>
  );
}
