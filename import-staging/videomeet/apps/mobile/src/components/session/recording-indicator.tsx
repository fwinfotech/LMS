import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRecordingState } from '../../hooks/use-recording';

/**
 * Feature 008 (US1/US2) — the always-visible recording indicator. Shown for ALL
 * participants whenever the room is being recorded (incl. a mid-recording joiner —
 * the truth is the REST `GET …/recording`, reconciled by the session socket). The
 * cue is NON-COLOR (a recording-dot glyph + the localized "Recording" text, never
 * color alone) inside a polite live region so start/stop is ANNOUNCED to assistive
 * technology. The indicator is NEVER suppressed while recording — there is no
 * silent capture by construction. Mirrors apps/web's RecordingIndicator.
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

  // Announce the transition (start → "recording started", stop → "stopped"),
  // tracking the previous value so we announce only on a CHANGE (the query polls).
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
    <View>
      {/* The polite live region — start/stop is announced to assistive tech. */}
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole="text"
        style={styles.srOnly}
      >
        {announcement}
      </Text>
      {active ? (
        <View style={styles.indicator} accessibilityRole="text">
          {/* Non-color cue: a glyph AND the text label (never color alone). */}
          <Text accessibilityElementsHidden style={styles.dot}>
            {'●'}
          </Text>
          <Text style={styles.label}>
            {t('session.recording.indicator.label')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  indicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#b00020',
  },
  dot: {
    color: '#b00020',
    fontSize: 12,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#b00020',
  },
  srOnly: {
    height: 0,
    width: 0,
    overflow: 'hidden',
  },
});
