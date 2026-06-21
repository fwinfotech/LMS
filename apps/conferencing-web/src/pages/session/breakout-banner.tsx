import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type BreakoutRoomMemberDto,
  type MyBreakoutPlacementDto,
  useMyPlacement,
} from '../../hooks/use-breakouts';
import { type Room, switchRoom } from '../../lib/livekit';

/**
 * T076/T079/T081 — the participant in-breakout banner (US1/US4/US6/US8). Renders
 * which breakout the caller is in (from `GET …/breakouts/me`), the breakout's
 * roster INCLUDING any visible OBSERVER (the host/assistant is shown present —
 * never hidden, FR-016), the server-authoritative countdown + the closing-warning
 * with the grace window (US6), and the read-only inherited recording posture (US8).
 *
 * When the authoritative placement changes (a `session:breakout_moved` /
 * `session:breakout_returned` delta invalidated the my-placement query, which
 * refetched), the banner drives the `lib/livekit` `switchRoom` to the TARGET-ROOM
 * credential (the token is never on the socket — it is read here), ANNOUNCES the
 * change via an `aria-live` region ("you have been moved to <room>" / "returning to
 * the main room"), and MANAGES FOCUS across the transition so a screen-reader user
 * is not lost when re-credentialed (WCAG 2.2 AA, FR-026). The media switch is mocked
 * at the `lib/livekit` boundary in tests; with no live SFU it is a safe no-op.
 */
export function BreakoutBanner({
  sessionToken,
  meetingId,
  room,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  /** The live SFU room from `use-livekit-room` (null in dev/test — no live SFU). */
  room: Room | null;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const placement = useMyPlacement(sessionToken, meetingId, { enabled });
  const data = placement.data;

  // The announcement surfaced to assistive technology on a room transition.
  const [announcement, setAnnouncement] = useState('');
  // The closing-warning surfaced when a warning delta marks the timer warningEmitted.
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // The last room we drove the media switch to, so we switch only on an actual
  // change (the query polls/invalidates frequently — we must not re-join each tick).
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
    // credential (or back to main when roomId is null), then announce + focus.
    if (room !== null) {
      void switchRoom(room, data.serverUrl, data.mediaToken);
    }
    if (nextRoomId === null) {
      setAnnouncement(t('session.breakout.banner.returnedToMain'));
    } else {
      setAnnouncement(
        t('session.breakout.banner.movedTo', {
          room: data.roomName ?? t('session.breakout.banner.aRoom'),
        }),
      );
    }
    // Move focus to the banner heading so a screen-reader user lands on the new
    // context rather than being stranded on a now-stale control (FR-026).
    headingRef.current?.focus();
  }, [data, room, t]);

  if (sessionToken === null || data === undefined) return null;

  // Only render the in-breakout surface when the caller is actually in a breakout.
  const inBreakout = data.roomId !== null && data.breakoutSessionId !== null;

  return (
    <section aria-label={t('session.breakout.banner.title')} className="breakout-banner">
      {/* The ARIA live region — room transitions are announced to assistive tech. */}
      <div aria-live="assertive" className="sr-only" data-testid="breakout-live-region">
        {announcement}
      </div>

      {inBreakout ? (
        <>
          <h2 ref={headingRef} tabIndex={-1}>
            {t('session.breakout.banner.inRoom', {
              room: data.roomName ?? t('session.breakout.banner.aRoom'),
            })}
          </h2>

          {/* US6 — the server-authoritative countdown + the closing-warning/grace. */}
          {data.timer !== null && <BannerTimer timer={data.timer} />}

          {/* US8 — the inherited recording posture (read-only, non-color cue). */}
          {data.chatScope.available && (
            <p role="status">{t('session.breakout.banner.chatAvailable')}</p>
          )}

          {/* The breakout roster — includes any visible OBSERVER (FR-016). */}
          <ul aria-label={t('session.breakout.banner.membersHeading')}>
            {data.roomMembers.map((m: BreakoutRoomMemberDto) => (
              <li key={m.participantId} data-participant-id={m.participantId}>
                <span>{m.displayName}</span>
                {m.role === 'OBSERVER' && (
                  <span className="breakout-observer-tag">
                    {'👁 ' + t('session.breakout.banner.observer')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        // Back in the main room — surface nothing intrusive, but keep the live
        // region mounted so the "returning to main" announcement is read.
        <p className="sr-only">{t('session.breakout.banner.inMain')}</p>
      )}
    </section>
  );
}

/** US6 — the participant countdown + the closing-warning with the grace window.
 * Rendered from server truth (`remainingSec` + `warningEmitted`); never owned by
 * the client. The warning is announced via an aria-live region. */
function BannerTimer({ timer }: { timer: NonNullable<MyBreakoutPlacementDto['timer']> }) {
  const { t } = useTranslation();
  const remaining = Math.max(0, Math.floor(timer.remainingSec));
  return (
    <div className="breakout-banner-timer">
      <p role="status" aria-live="polite">
        {t('session.breakout.timer.remaining', { sec: remaining })}
      </p>
      {timer.warningEmitted && (
        <p role="alert" aria-live="assertive">
          {t('session.breakout.banner.closingWarning', { sec: remaining })}
        </p>
      )}
    </div>
  );
}
