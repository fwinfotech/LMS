import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { apiErrorCode } from '../../lib/api-error';
import { getGuestToken } from '../../context/guest-store';
import { getStoredDeviceChoice } from '../../lib/media-devices';
import { useMediaRoom } from '../../lib/media-room';
import {
  useConfirmConnect,
  useLeaveSession,
  useMintMediaToken,
  useSessionRoom,
  useSetRoomMode,
  useUpdateSelf,
  type MediaRoomMode,
  type MediaTokenResponseDto,
  type RosterEntryDto,
} from '../../hooks/use-session';
import { useSessionSocket } from '../../hooks/use-session-socket';
import { useShareState } from '../../hooks/use-screen-share';
import { useRequiredConsent } from '../../hooks/use-consent';
import { ConsentDialog } from '../../components/consent-dialog';
import { ConsentWithdraw } from '../../components/consent-withdraw';
import { RecordingIndicator } from '../../components/session/recording-indicator';
import { RecordingControls } from '../../components/session/recording-controls';
import {
  ScreenSharePanel,
  ShareTileControls,
} from '../../components/session/screen-share-panel';
import { ChatPanel } from '../../components/session/chat-panel';
import { BreakoutPanel } from '../../components/session/breakout-panel';
import { BreakoutBanner } from '../../components/session/breakout-banner';
import type { SessionStackParamList } from '../../navigation/types';

const ROOM_MODES: MediaRoomMode[] = [
  'CONSULTATION',
  'CLASS',
  'PRIVATE',
  'OBSERVATION',
  'LOW_BANDWIDTH',
];

const MODE_LABEL = {
  CONSULTATION: 'session.mode.CONSULTATION',
  CLASS: 'session.mode.CLASS',
  PRIVATE: 'session.mode.PRIVATE',
  OBSERVATION: 'session.mode.OBSERVATION',
  LOW_BANDWIDTH: 'session.mode.LOW_BANDWIDTH',
} as const;

const QUALITY_LABEL = {
  GOOD: 'session.quality.GOOD',
  FAIR: 'session.quality.FAIR',
  POOR: 'session.quality.POOR',
  UNKNOWN: 'session.quality.UNKNOWN',
} as const;

type Nav = NativeStackNavigationProp<SessionStackParamList, 'SessionRoom'>;

/**
 * Features 004–008 — the live in-call session screen. On mount (after consent is
 * satisfied) it mints a media token, confirms connect, and renders the
 * authoritative roster + mode from the control plane. The media plane is the
 * mockable `useMediaRoom` boundary; when serverUrl is null it shows a "media plane
 * unavailable" notice and renders from the control plane. Self mic/camera/noise
 * (self-control absolute), connection-quality + reconnect banners, the host mode
 * picker, the always-visible recording indicator + host controls, the screen-share
 * surface, the chat panel, and the host/participant breakout surfaces are layered
 * here. A 403 NOT_ADMITTED routes back to the lobby (003's authority); a 403
 * CONSENT_REQUIRED re-opens the consent gate (the server is the backstop). Mirrors
 * apps/web's SessionRoomPage.
 */
export function SessionRoomScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<SessionStackParamList, 'SessionRoom'>>();
  const meetingId = route.params.meetingId;
  const sessionToken = getGuestToken() ?? route.params.token ?? '';

  const consent = useRequiredConsent(sessionToken, meetingId);
  const consentBlocked = consent.data?.allSatisfied === false;
  const consentSatisfied = !consentBlocked;

  const mint = useMintMediaToken();
  const [credential, setCredential] = useState<MediaTokenResponseDto | null>(
    null,
  );
  const connect = useConfirmConnect(meetingId);
  const room = useSessionRoom(sessionToken, meetingId, {
    enabled: credential !== null,
  });
  const updateSelf = useUpdateSelf(meetingId);
  const setMode = useSetRoomMode(meetingId);
  const leave = useLeaveSession(meetingId);
  useSessionSocket({ meetingId, token: sessionToken });

  const share = useShareState(sessionToken, meetingId, {
    enabled: credential !== null,
  });

  const devices = getStoredDeviceChoice();
  const media = useMediaRoom({
    serverUrl: credential?.serverUrl ?? null,
    token: credential?.mediaToken ?? null,
    audioDeviceId: devices.audioDeviceId,
    videoDeviceId: devices.videoDeviceId,
  });

  const [micMuted, setMicMuted] = useState(true);
  const [cameraOn, setCameraOn] = useState(!devices.cameraDisabled);
  const [noiseSuppression, setNoiseSuppression] = useState(false);
  const [noiseAttempted, setNoiseAttempted] = useState(false);
  const started = useRef(false);

  // Mint once consent is satisfied, then confirm connect. Deferred until consent
  // so a required-consent meeting shows the pre-join dialog first; the server gate
  // is the backstop.
  useEffect(() => {
    if (started.current || sessionToken === '') return;
    if (!consentSatisfied) return;
    started.current = true;
    mint.mutate(sessionToken, {
      onSuccess: (cred) => {
        setCredential(cred);
        connect.mutate({ sessionToken });
      },
    });
    // Mint + connect run once per mount (guarded by `started`), after consent.
  }, [sessionToken, consentSatisfied, mint, connect]);

  // A 403 NOT_ADMITTED routes back to the lobby waiting view (003's authority).
  const mintCode = apiErrorCode(mint.error);
  useEffect(() => {
    if (mintCode === 'NOT_ADMITTED') {
      navigation.navigate('Lobby', { token: sessionToken });
    }
  }, [mintCode, navigation, sessionToken]);

  // The server gate is the backstop: a 403 CONSENT_REQUIRED re-opens the dialog.
  useEffect(() => {
    if (mintCode === 'CONSENT_REQUIRED') {
      started.current = false;
      void consent.refetch();
    }
  }, [mintCode, consent]);

  function toggleMute(): void {
    if (sessionToken === '') return;
    const next = !micMuted;
    setMicMuted(next);
    updateSelf.mutate({ sessionToken, micMuted: next });
  }

  function toggleCamera(): void {
    if (sessionToken === '') return;
    const next = !cameraOn;
    setCameraOn(next);
    updateSelf.mutate({ sessionToken, cameraOn: next });
  }

  function toggleNoise(): void {
    if (sessionToken === '') return;
    const next = !noiseSuppression;
    setNoiseSuppression(next);
    setNoiseAttempted(true);
    void media.applyNoiseSuppression(next);
    updateSelf.mutate({ sessionToken, noiseSuppression: next });
  }

  function changeMode(mode: MediaRoomMode): void {
    if (sessionToken === '') return;
    setMode.mutate({ sessionToken, mode });
  }

  if (sessionToken === '') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('session.room.title')}
        </Text>
        <Text style={styles.alert} accessibilityRole="alert">
          {t('session.room.notAdmitted')}
        </Text>
      </ScrollView>
    );
  }

  if (mintCode === 'NOT_ADMITTED') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('session.room.title')}
        </Text>
        <Text
          style={styles.alert}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {t('session.room.notAdmitted')}
        </Text>
      </ScrollView>
    );
  }

  // Consent gate (feature 012, US1): block on the non-dismissable pre-join consent
  // dialog before any media is requested while required consent is outstanding.
  if (consentBlocked && credential === null) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('session.room.title')}
        </Text>
        <ConsentDialog
          meetingId={meetingId}
          sessionToken={sessionToken}
          onAllSatisfied={() => void consent.refetch()}
        />
      </ScrollView>
    );
  }

  const data = room.data;
  const selfRole = data?.selfRole ?? 'PARTICIPANT';
  const isHost = selfRole === 'HOST';
  const roster = data?.roster ?? [];
  const mode = data?.mode ?? 'CONSULTATION';

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('session.room.title')}
      </Text>

      {/* Connection-quality indicator with a non-color textual cue. */}
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {t('session.quality.label')}: {t(QUALITY_LABEL[media.quality])}
      </Text>

      {/* Resilience banners. */}
      {media.audioFirst ? (
        <Text
          style={styles.status}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
        >
          {t('session.resilience.audioFirst')}
        </Text>
      ) : null}
      {media.lifecycle === 'reconnecting' ? (
        <Text
          style={styles.status}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
        >
          {t('session.resilience.reconnecting')}
        </Text>
      ) : null}
      {media.lifecycle === 'disconnected' ? (
        <View>
          <Text
            style={styles.alert}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
          >
            {t('session.resilience.disconnected')}
          </Text>
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            onPress={() => {
              started.current = false;
              setCredential(null);
              mint.mutate(sessionToken, {
                onSuccess: (cred) => {
                  setCredential(cred);
                  connect.mutate({ sessionToken });
                },
              });
            }}
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.resilience.rejoin')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Media plane unavailable in dev/test — render from the control plane. */}
      {media.lifecycle === 'unavailable' ? (
        <Text style={styles.status} accessibilityRole="text">
          {t('session.room.mediaUnavailable')}
        </Text>
      ) : null}

      {/* Active room mode. */}
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {t('session.mode.label')}: {t(MODE_LABEL[mode])}
      </Text>

      {/* Host-only mode picker (hidden for non-hosts; the server still authorizes). */}
      {isHost ? (
        <View
          style={styles.subBlock}
          accessibilityLabel={t('session.mode.picker')}
        >
          <Text style={styles.label}>{t('session.mode.picker')}</Text>
          <View style={styles.modeRow}>
            {ROOM_MODES.map((m) => {
              const selected = mode === m;
              return (
                <Pressable
                  key={m}
                  style={[styles.chip, selected ? styles.chipSelected : null]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => changeMode(m)}
                >
                  <Text
                    style={
                      selected ? styles.chipTextSelected : styles.chipText
                    }
                  >
                    {t(MODE_LABEL[m])}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {apiErrorCode(setMode.error) === 'PERMISSION_DENIED' ? (
            <Text style={styles.alert} accessibilityRole="alert">
              {t('session.mode.denied')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Recording indicator — ALWAYS visible to EVERY participant when recording. */}
      <RecordingIndicator
        meetingId={meetingId}
        sessionToken={sessionToken}
        enabled={credential !== null}
      />

      {/* Self controls (self-only — there is no control to mute another). */}
      <View
        style={styles.subBlock}
        accessibilityLabel={t('session.room.label')}
      >
        {/* Host-only record toggle + consent-prompt flow (feature 008). */}
        <RecordingControls
          meetingId={meetingId}
          sessionToken={sessionToken}
          canRecord={isHost}
          enabled={credential !== null}
        />
        {/* In-session consent withdrawal (feature 012, DPDP). */}
        <ConsentWithdraw meetingId={meetingId} sessionToken={sessionToken} />
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          accessibilityState={{ selected: micMuted }}
          onPress={toggleMute}
        >
          <Text style={styles.secondaryButtonText}>
            {micMuted
              ? t('session.controls.unmute')
              : t('session.controls.mute')}
          </Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          accessibilityState={{ selected: cameraOn }}
          onPress={toggleCamera}
        >
          <Text style={styles.secondaryButtonText}>
            {cameraOn
              ? t('session.controls.cameraOff')
              : t('session.controls.cameraOn')}
          </Text>
        </Pressable>
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          accessibilityState={{ selected: noiseSuppression }}
          onPress={toggleNoise}
        >
          <Text style={styles.secondaryButtonText}>
            {noiseSuppression
              ? t('session.controls.noiseSuppressionOff')
              : t('session.controls.noiseSuppressionOn')}
          </Text>
        </Pressable>
        {noiseAttempted && !media.noiseSuppressionAvailable ? (
          <Text
            style={styles.status}
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
          >
            {t('session.controls.noiseUnavailable')}
          </Text>
        ) : null}
      </View>

      {/* Screen sharing (feature 005). */}
      <ScreenSharePanel
        meetingId={meetingId}
        sessionToken={sessionToken}
        isHost={isHost}
        shareState={share.data}
        media={media}
      />

      {/* Chat (feature 006). */}
      <ChatPanel
        meetingId={meetingId}
        sessionToken={sessionToken}
        enabled={credential !== null}
      />

      {/* Breakouts (feature 007) — host panel for hosts; the banner for everyone. */}
      {isHost ? (
        <BreakoutPanel
          meetingId={meetingId}
          sessionToken={sessionToken}
          roster={roster}
          enabled={credential !== null}
        />
      ) : null}
      <BreakoutBanner
        meetingId={meetingId}
        sessionToken={sessionToken}
        switchRoom={media.switchRoom}
        enabled={credential !== null}
      />

      {/* The roster (authoritative from the control plane). */}
      <View style={styles.subBlock}>
        <Text style={styles.heading} accessibilityRole="header">
          {t('session.room.rosterHeading', { n: roster.length })}
        </Text>
        {roster.map((entry) => (
          <RosterTile
            key={entry.participantId}
            entry={entry}
            isHost={isHost}
            meetingId={meetingId}
            sessionToken={sessionToken}
            pinned={media.pinnedTrackId === entry.participantId}
            onPin={() => media.pinTrack(entry.participantId)}
            onUnpin={media.clearPin}
          />
        ))}
      </View>

      <Pressable
        style={styles.leaveButton}
        accessibilityRole="button"
        onPress={() => {
          leave.mutate(sessionToken);
          navigation.navigate('Lobby', { token: sessionToken });
        }}
      >
        <Text style={styles.buttonText}>{t('session.room.leave')}</Text>
      </Pressable>
    </ScrollView>
  );
}

/** One roster tile with non-color mute/camera cues. Hosts get a per-participant
 * share grant/revoke affordance (005 US2); every viewer gets a personal pin (US5). */
function RosterTile({
  entry,
  isHost,
  meetingId,
  sessionToken,
  pinned,
  onPin,
  onUnpin,
}: {
  entry: RosterEntryDto;
  isHost: boolean;
  meetingId: string;
  sessionToken: string | null;
  pinned: boolean;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.tile}>
      <Text style={styles.tileName}>{entry.displayName}</Text>
      <Text style={styles.tileMeta}>
        {entry.micMuted
          ? '🔇 ' + t('session.room.muted')
          : '🎤 ' + t('session.room.unmuted')}
        {'   '}
        {entry.cameraOn
          ? t('session.room.cameraOnLabel')
          : t('session.room.cameraOffLabel')}
        {entry.listenOnly ? '   ' + t('session.room.listenOnly') : ''}
      </Text>
      <ShareTileControls
        meetingId={meetingId}
        sessionToken={sessionToken}
        entry={entry}
        isHost={isHost}
        pinned={pinned}
        onPin={onPin}
        onUnpin={onUnpin}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    gap: 10,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    color: '#444',
  },
  status: {
    fontSize: 14,
  },
  alert: {
    fontSize: 14,
    color: '#b00020',
  },
  subBlock: {
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingTop: 12,
  },
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  chipSelected: {
    backgroundColor: '#1f6feb',
  },
  chipText: {
    color: '#1f6feb',
    fontSize: 13,
  },
  chipTextSelected: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  tile: {
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    gap: 2,
  },
  tileName: {
    fontSize: 15,
    fontWeight: '600',
  },
  tileMeta: {
    fontSize: 13,
    color: '#444',
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 15,
    fontWeight: '600',
  },
  button: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  leaveButton: {
    marginTop: 16,
    backgroundColor: '#444',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
  },
});
