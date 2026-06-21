import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordingState } from '../../hooks/use-recording';

/**
 * T064 — the always-visible recording indicator (US1/US2). Shown for ALL
 * participants whenever the room is being recorded (incl. a mid-recording joiner —
 * the indicator truth is the REST `GET …/recording`, reconciled by the session
 * socket). The cue is NON-COLOR (a recording-dot icon + the localized text
 * "Recording", not color alone, FR-028/SC-014) inside an `aria-live="polite"`
 * region so the start/stop is ANNOUNCED to assistive technology. The indicator is
 * NEVER suppressed/role-hidden while recording — there is no silent capture by
 * construction (the server broadcasts the same committed transition). All strings
 * are `session.recording.*` i18n keys (en + hi).
 */
export function RecordingIndicator({
  sessionToken,
  meetingId,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const state = useRecordingState(sessionToken, meetingId, { enabled });
  const active = state.data?.recordingActive ?? false;

  // Announce the transition to assistive technology (start → "recording started",
  // stop → "recording stopped"), tracking the previous value so we announce only
  // on a CHANGE (the query polls/invalidates frequently).
  const [announcement, setAnnouncement] = useState('');
  const lastActiveRef = useRef<boolean | undefined>(undefined);

  useEffect(() => {
    if (state.data === undefined) return;
    if (lastActiveRef.current === undefined) {
      lastActiveRef.current = active;
      return;
    }
    if (lastActiveRef.current === active) return;
    lastActiveRef.current = active;
    setAnnouncement(
      active
        ? t('session.recording.indicator.startedAnnounce')
        : t('session.recording.indicator.stoppedAnnounce'),
    );
  }, [active, state.data, t]);

  return (
    <div className="recording-indicator-wrap">
      {/* The polite live region — start/stop is announced to assistive tech. */}
      <div aria-live="polite" className="sr-only" data-testid="recording-live-region">
        {announcement}
      </div>
      {active && (
        <span
          className="recording-indicator"
          role="status"
          data-testid="recording-indicator"
        >
          {/* Non-color cue: an icon AND the text label (never color alone). */}
          <span aria-hidden="true" className="recording-indicator-dot">
            ●
          </span>
          <span className="recording-indicator-label">
            {t('session.recording.indicator.label')}
          </span>
        </span>
      )}
    </div>
  );
}
