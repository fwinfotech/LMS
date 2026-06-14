import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  useMyPlacement,
  type BreakoutRoomMemberDto,
  type MyBreakoutPlacementDto,
} from '../../hooks/use-breakouts';

/**
 * Feature 007 (US1/US4/US6/US8) — the participant in-breakout banner. Renders
 * which breakout the caller is in (from `GET …/breakouts/me`), the breakout's
 * roster INCLUDING any visible OBSERVER (the host/assistant is shown present —
 * never hidden, FR-016), the server-authoritative countdown + the closing-warning
 * (US6), and the read-only inherited recording posture (US8).
 *
 * When the authoritative placement CHANGES (a move/return delta refetched the
 * my-placement query), the banner drives the media boundary `switchRoom` to the
 * TARGET-ROOM credential (the token is never on the socket — it is read here) and
 * ANNOUNCES the change via a live region ("you've been moved to <room>" /
 * "returning to the main room"). The media switch is mocked at the boundary; with
 * no live SFU it is a safe no-op. Mirrors apps/web's BreakoutBanner.
 */
export function BreakoutBanner({
  sessionToken,
  meetingId,
  switchRoom,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  /** The media-boundary room switch (null/no-op in dev/test — no live SFU). */
  switchRoom: (serverUrl: string | null, token: string | null) => Promise<void>;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const placement = useMyPlacement(sessionToken, meetingId, { enabled });
  const data = placement.data;

  const [announcement, setAnnouncement] = useState('');
  // The last room we drove the media switch to, so we switch only on an actual
  // change (the query polls/invalidates frequently — never re-join each tick).
  const lastRoomIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (data === undefined) return;
    const nextRoomId = data.roomId;
    // First load: record the placement without announcing / switching (the room
    // already joined the main room on mount; the banner only reacts to CHANGES).
    if (lastRoomIdRef.current === undefined) {
      lastRoomIdRef.current = nextRoomId;
      return;
    }
    if (lastRoomIdRef.current === nextRoomId) return;
    lastRoomIdRef.current = nextRoomId;

    // The authoritative placement changed — switch the media room to the target
    // credential (or back to main when roomId is null), then announce.
    void switchRoom(data.serverUrl, data.mediaToken);
    if (nextRoomId === null) {
      setAnnouncement(t('session.breakout.banner.returnedToMain'));
    } else {
      setAnnouncement(
        t('session.breakout.banner.movedTo', {
          room: data.roomName ?? t('session.breakout.banner.aRoom'),
        }),
      );
    }
  }, [data, switchRoom, t]);

  if (sessionToken === null || data === undefined) return null;

  const inBreakout = data.roomId !== null && data.breakoutSessionId !== null;

  return (
    <View
      style={styles.banner}
      accessibilityLabel={t('session.breakout.banner.title')}
    >
      {/* The live region — room transitions are announced to assistive tech. */}
      <Text
        accessibilityLiveRegion="assertive"
        accessibilityRole="text"
        style={styles.srOnly}
      >
        {announcement}
      </Text>

      {inBreakout ? (
        <>
          <Text style={styles.heading} accessibilityRole="header">
            {t('session.breakout.banner.inRoom', {
              room: data.roomName ?? t('session.breakout.banner.aRoom'),
            })}
          </Text>

          {/* US6 — the server-authoritative countdown + the closing-warning. */}
          {data.timer !== null ? <BannerTimer timer={data.timer} /> : null}

          {/* US8 — the inherited chat posture (read-only). */}
          {data.chatScope.available ? (
            <Text style={styles.status} accessibilityRole="text">
              {t('session.breakout.banner.chatAvailable')}
            </Text>
          ) : null}

          {/* The breakout roster — includes any visible OBSERVER (FR-016). */}
          <Text style={styles.subHeading} accessibilityRole="header">
            {t('session.breakout.banner.membersHeading')}
          </Text>
          {data.roomMembers.map((m: BreakoutRoomMemberDto) => (
            <Text key={m.participantId} style={styles.member}>
              {m.displayName}
              {m.role === 'OBSERVER'
                ? '  👁 ' + t('session.breakout.banner.observer')
                : ''}
            </Text>
          ))}
        </>
      ) : (
        // Back in the main room — keep the live region mounted (above) so the
        // "returning to main" announcement is read.
        <Text style={styles.srOnly}>{t('session.breakout.banner.inMain')}</Text>
      )}
    </View>
  );
}

/** US6 — the participant countdown + closing-warning. Rendered from server truth
 * (`remainingSec` + `warningEmitted`); never owned by the client. */
function BannerTimer({
  timer,
}: {
  timer: NonNullable<MyBreakoutPlacementDto['timer']>;
}) {
  const { t } = useTranslation();
  const remaining = Math.max(0, Math.floor(timer.remainingSec));
  return (
    <View style={styles.timer}>
      <Text
        style={styles.status}
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
      >
        {t('session.breakout.timer.remaining', { sec: remaining })}
      </Text>
      {timer.warningEmitted ? (
        <Text
          style={styles.warning}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {t('session.breakout.banner.closingWarning', { sec: remaining })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 10,
    padding: 12,
    gap: 4,
    backgroundColor: '#f5f8ff',
  },
  heading: {
    fontSize: 15,
    fontWeight: '600',
  },
  subHeading: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 6,
  },
  status: {
    fontSize: 14,
  },
  warning: {
    fontSize: 14,
    fontWeight: '600',
    color: '#b00020',
  },
  member: {
    fontSize: 14,
  },
  timer: {
    gap: 2,
  },
  srOnly: {
    height: 0,
    width: 0,
    overflow: 'hidden',
  },
});
