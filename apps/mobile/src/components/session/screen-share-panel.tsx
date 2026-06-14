import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import { SHARE_PIN_SENTINEL, type UseMediaRoomResult } from '../../lib/media-room';
import {
  useCancelShareRequest,
  useDecideShareRequest,
  useGrantSharePermission,
  useRequestShare,
  useRevokeSharePermission,
  useSetSharePolicy,
  useSetSpotlight,
  useStartShare,
  useStopShare,
  type PendingShareRequestDto,
  type ShareStateDto,
  type SharePermissionMode,
} from '../../hooks/use-screen-share';
import type { RosterEntryDto } from '../../hooks/use-session';

const SHARE_POLICY_MODES: SharePermissionMode[] = [
  'HOST_ONLY',
  'EXPLICIT_GRANT',
  'ALL_PARTICIPANTS',
];

/** Static map of policy-mode → i18n key (no dynamic key construction; strict i18n). */
const POLICY_LABEL = {
  HOST_ONLY: 'session.share.policy.HOST_ONLY',
  EXPLICIT_GRANT: 'session.share.policy.EXPLICIT_GRANT',
  ALL_PARTICIPANTS: 'session.share.policy.ALL_PARTICIPANTS',
} as const;

const CONTENT_TYPE_LABEL = {
  SCREEN: 'session.share.contentType.SCREEN',
  WINDOW: 'session.share.contentType.WINDOW',
  TAB: 'session.share.contentType.TAB',
} as const;

/**
 * Feature 005 (US1–US5) — the in-session screen-share surface. Server-authoritative
 * share state drives every affordance; the control plane re-checks on each write
 * (default-deny). The media plane (capture + publish) is the `lib/media-room`
 * boundary (mocked in jest). Accessibility: keyboard/touch-operable controls,
 * non-color cues ("is sharing / is spotlighted / pinned" carry glyph + text), and
 * a polite live region announces the active share + spotlight changes. Mirrors
 * apps/web's ScreenSharePanel.
 */
export function ScreenSharePanel({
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
  media: UseMediaRoomResult;
}) {
  const { t } = useTranslation();
  const startShare = useStartShare(meetingId);
  const stopShare = useStopShare(meetingId);
  const setPolicy = useSetSharePolicy(meetingId);
  const requestShare = useRequestShare(meetingId);
  const decideRequest = useDecideShareRequest(meetingId);
  const cancelRequest = useCancelShareRequest(meetingId);
  const setSpotlight = useSetSpotlight(meetingId);
  // Track this viewer's own pending request id so it can be cancelled (US3).
  const [ownRequestId, setOwnRequestId] = useState<string | null>(null);

  if (sessionToken === null) return null;

  const active = shareState?.activeShare ?? null;
  const canShare = shareState?.canShare ?? false;
  const isSharing = active !== null;
  const pendingRequests = shareState?.pendingRequests ?? [];
  const spotlit = shareState?.spotlightParticipantId ?? null;
  const startDenied = apiErrorCode(startShare.error) === 'SHARE_NOT_PERMITTED';
  const showRequestAffordance = !isHost && !canShare;

  async function onStartShare(): Promise<void> {
    if (sessionToken === null) return;
    // Open the platform picker FIRST; a cancelled/denied capture is a client
    // condition — we never call start (Edge Cases). With no live SFU the boundary
    // resolves null and the share is mocked (the control plane still records it).
    let contentType: 'SCREEN' | 'WINDOW' | 'TAB' | null;
    try {
      contentType = await media.publishShare();
    } catch {
      return;
    }
    startShare.mutate(
      { sessionToken, contentType: contentType ?? 'SCREEN' },
      {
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

  const sharePinned = media.pinnedTrackId === SHARE_PIN_SENTINEL;

  return (
    <View style={styles.section} accessibilityLabel={t('session.share.label')}>
      <Text style={styles.heading} accessibilityRole="header">
        {t('session.share.label')}
      </Text>

      {media.lifecycle === 'unavailable' ? (
        <Text style={styles.status} accessibilityRole="text">
          {t('session.share.mediaUnavailable')}
        </Text>
      ) : null}

      {/* Authoritative active-share status with a non-color cue + live region. */}
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {isSharing
          ? '🖥 ' +
            t('session.share.activeBy', {
              name: active.presenterDisplayName,
              type: t(CONTENT_TYPE_LABEL[active.contentType]),
            })
          : t('session.share.none')}
      </Text>
      {spotlit !== null ? (
        <Text
          style={styles.status}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
        >
          {'⭐ ' + t('session.share.spotlightActive')}
        </Text>
      ) : null}

      {/* US1 — start / stop the share (server-gated; the server re-checks). */}
      {canShare && !isSharing ? (
        <Pressable
          style={styles.button}
          accessibilityRole="button"
          onPress={() => void onStartShare()}
        >
          <Text style={styles.buttonText}>{t('session.share.start')}</Text>
        </Pressable>
      ) : null}
      {isSharing && canShare && !isHost ? (
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={onStopShare}
        >
          <Text style={styles.secondaryButtonText}>
            {t('session.share.stop')}
          </Text>
        </Pressable>
      ) : null}
      {apiErrorCode(startShare.error) === 'ANOTHER_PARTICIPANT_SHARING' ? (
        <Text style={styles.error} accessibilityRole="alert">
          {t('session.share.anotherSharing')}
        </Text>
      ) : null}

      {/* US3 — request-to-share for an unauthorized participant. */}
      {showRequestAffordance ? (
        <View style={styles.subBlock}>
          {ownRequestId === null ? (
            <Pressable
              style={styles.button}
              accessibilityRole="button"
              onPress={() =>
                requestShare.mutate(
                  { sessionToken },
                  { onSuccess: (r) => setOwnRequestId(r.shareEventId) },
                )
              }
            >
              <Text style={styles.buttonText}>{t('session.share.request')}</Text>
            </Pressable>
          ) : (
            <>
              <Text
                style={styles.status}
                accessibilityRole="text"
                accessibilityLiveRegion="polite"
              >
                {t('session.share.requestPending')}
              </Text>
              <Pressable
                style={styles.secondaryButton}
                accessibilityRole="button"
                onPress={() =>
                  cancelRequest.mutate(
                    { sessionToken, shareEventId: ownRequestId },
                    { onSuccess: () => setOwnRequestId(null) },
                  )
                }
              >
                <Text style={styles.secondaryButtonText}>
                  {t('session.share.cancelRequest')}
                </Text>
              </Pressable>
            </>
          )}
          {apiErrorCode(requestShare.error) === 'ALREADY_PERMITTED' ? (
            <Text style={styles.status} accessibilityRole="text">
              {t('session.share.alreadyPermitted')}
            </Text>
          ) : null}
          {startDenied ? (
            <Text style={styles.error} accessibilityRole="alert">
              {t('session.share.notPermitted')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* US2 — host general policy (toggle row) + host stop-any (host override). */}
      {isHost ? (
        <View style={styles.subBlock}>
          <Text style={styles.label}>{t('session.share.policyLabel')}</Text>
          <View style={styles.policyRow}>
            {SHARE_POLICY_MODES.map((mode) => {
              const selected =
                (shareState?.permissionMode ?? 'HOST_ONLY') === mode;
              return (
                <Pressable
                  key={mode}
                  style={[styles.chip, selected ? styles.chipSelected : null]}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() =>
                    setPolicy.mutate({ sessionToken, permissionMode: mode })
                  }
                >
                  <Text
                    style={
                      selected ? styles.chipTextSelected : styles.chipText
                    }
                  >
                    {t(POLICY_LABEL[mode])}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {isSharing ? (
            <Pressable
              style={styles.secondaryButton}
              accessibilityRole="button"
              onPress={() => onHostStop(active.shareEventId)}
            >
              <Text style={styles.secondaryButtonText}>
                {t('session.share.hostStop')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* US4 — host presenter spotlight (host-authoritative, recorded). */}
      {isHost && isSharing ? (
        <View style={styles.subBlock}>
          {spotlit === active.presenterParticipantId ? (
            <Pressable
              style={styles.secondaryButton}
              accessibilityRole="button"
              onPress={() =>
                setSpotlight.mutate({
                  sessionToken,
                  spotlightParticipantId: null,
                })
              }
            >
              <Text style={styles.secondaryButtonText}>
                {t('session.share.unspotlight')}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.button}
              accessibilityRole="button"
              onPress={() =>
                setSpotlight.mutate({
                  sessionToken,
                  spotlightParticipantId: active.presenterParticipantId,
                })
              }
            >
              <Text style={styles.buttonText}>
                {t('session.share.spotlight')}
              </Text>
            </Pressable>
          )}
          {apiErrorCode(setSpotlight.error) === 'SHARE_SPOTLIGHT_DENIED' ? (
            <Text style={styles.error} accessibilityRole="alert">
              {t('session.share.spotlightDenied')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* US3 — the host pending-requests list with per-request grant/deny. */}
      {isHost && pendingRequests.length > 0 ? (
        <View style={styles.subBlock}>
          <Text style={styles.label} accessibilityRole="header">
            {t('session.share.requestsHeading', { n: pendingRequests.length })}
          </Text>
          {pendingRequests.map((req: PendingShareRequestDto) => (
            <View key={req.shareEventId} style={styles.requestRow}>
              <Text style={styles.requestName}>{req.requesterDisplayName}</Text>
              <Pressable
                style={styles.smallButton}
                accessibilityRole="button"
                onPress={() =>
                  decideRequest.mutate({
                    sessionToken,
                    shareEventId: req.shareEventId,
                    decision: 'GRANT',
                  })
                }
              >
                <Text style={styles.buttonText}>
                  {t('session.share.grantRequest')}
                </Text>
              </Pressable>
              <Pressable
                style={styles.smallSecondary}
                accessibilityRole="button"
                onPress={() =>
                  decideRequest.mutate({
                    sessionToken,
                    shareEventId: req.shareEventId,
                    decision: 'DENY',
                  })
                }
              >
                <Text style={styles.secondaryButtonText}>
                  {t('session.share.denyRequest')}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {/* US5 — pin/unpin the shared content for THIS viewer only (client-only). */}
      {isSharing ? (
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          accessibilityState={{ selected: sharePinned }}
          onPress={() =>
            sharePinned ? media.clearPin() : media.pinTrack(SHARE_PIN_SENTINEL)
          }
        >
          <Text style={styles.secondaryButtonText}>
            {sharePinned
              ? t('session.share.unpinContent')
              : t('session.share.pinContent')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Per-roster-tile host grant/revoke + personal pin (US2/US5). Rendered by the
 * session screen's roster so each tile gets its own affordances. */
export function ShareTileControls({
  meetingId,
  sessionToken,
  entry,
  isHost,
  pinned,
  onPin,
  onUnpin,
}: {
  meetingId: string;
  sessionToken: string | null;
  entry: RosterEntryDto;
  isHost: boolean;
  pinned: boolean;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const { t } = useTranslation();
  const grant = useGrantSharePermission(meetingId);
  const revoke = useRevokeSharePermission(meetingId);
  return (
    <View style={styles.tileControls}>
      {/* Per-viewer pin (US5) — personal, no network request, no audit. */}
      <Pressable
        style={styles.smallSecondary}
        accessibilityRole="button"
        accessibilityState={{ selected: pinned }}
        onPress={() => (pinned ? onUnpin() : onPin())}
      >
        <Text style={styles.secondaryButtonText}>
          {pinned ? t('session.share.unpin') : t('session.share.pin')}
        </Text>
      </Pressable>
      {isHost && entry.role !== 'HOST' && sessionToken !== null ? (
        <>
          <Pressable
            style={styles.smallButton}
            accessibilityRole="button"
            onPress={() =>
              grant.mutate({ sessionToken, participantId: entry.participantId })
            }
          >
            <Text style={styles.buttonText}>{t('session.share.grant')}</Text>
          </Pressable>
          <Pressable
            style={styles.smallSecondary}
            accessibilityRole="button"
            onPress={() =>
              revoke.mutate({ sessionToken, participantId: entry.participantId })
            }
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.share.revoke')}
            </Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingTop: 12,
    gap: 8,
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
  error: {
    color: '#b00020',
    fontSize: 14,
  },
  subBlock: {
    gap: 6,
  },
  policyRow: {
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
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  requestName: {
    fontSize: 14,
    flexGrow: 1,
  },
  tileControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  button: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1f6feb',
    fontSize: 14,
    fontWeight: '600',
  },
  smallButton: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  smallSecondary: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
});
