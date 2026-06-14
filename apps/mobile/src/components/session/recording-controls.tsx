import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import {
  useRecordingState,
  useStartRecording,
  useStopRecording,
} from '../../hooks/use-recording';

/**
 * Feature 008 (US1/US2) — the host-only record toggle + consent-prompt flow. Shown
 * ONLY to the host (`canRecord`). On start it surfaces the recording-consent NOTICE
 * BEFORE committing (reusing the batch-A consent presentation idiom — a
 * non-dismissable confirm/cancel prompt); on `CONSENT_NOT_SATISFIED` it shows
 * "recording cannot start until consent is satisfied"; on `RECORDING_NOT_PERMITTED`
 * the toggle is disabled-by-message (the server re-checks — never UI-only). The
 * always-visible indicator (rendered separately for ALL participants) flips from
 * the committed `recording_state`. Mirrors apps/web's RecordingControls.
 */
export function RecordingControls({
  sessionToken,
  meetingId,
  canRecord,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  /** The server signal that the caller may record (host). When false, no toggle. */
  canRecord: boolean;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const state = useRecordingState(sessionToken, meetingId, { enabled });
  const start = useStartRecording(meetingId);
  const stop = useStopRecording(meetingId);

  const [showConsent, setShowConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canRecord || sessionToken === null) return null;

  const active = state.data?.recordingActive ?? false;

  const onConfirmStart = (): void => {
    setShowConsent(false);
    start.mutate(
      { sessionToken },
      {
        onError: (err) => {
          const code = apiErrorCode(err);
          if (code === 'CONSENT_NOT_SATISFIED') {
            setError(t('session.recording.error.consentNotSatisfied'));
          } else if (code === 'RECORDING_NOT_PERMITTED') {
            setError(t('session.recording.error.notPermitted'));
          } else if (code === 'RECORDING_ALREADY_ACTIVE') {
            void state.refetch();
          } else {
            setError(t('session.recording.error.generic'));
          }
        },
      },
    );
  };

  const onStop = (): void => {
    setError(null);
    stop.mutate(
      { sessionToken },
      {
        onError: (err) => {
          if (apiErrorCode(err) === 'RECORDING_NOT_ACTIVE') {
            void state.refetch();
          } else {
            setError(t('session.recording.error.generic'));
          }
        },
      },
    );
  };

  return (
    <View style={styles.container}>
      {active ? (
        <Pressable
          style={styles.stopButton}
          accessibilityRole="button"
          accessibilityState={{ disabled: stop.isPending }}
          disabled={stop.isPending}
          onPress={onStop}
        >
          <Text style={styles.stopButtonText}>
            {t('session.recording.toggle.stop')}
          </Text>
        </Pressable>
      ) : (
        <Pressable
          style={styles.startButton}
          accessibilityRole="button"
          accessibilityState={{ disabled: start.isPending }}
          disabled={start.isPending}
          onPress={() => {
            setError(null);
            setShowConsent(true);
          }}
        >
          <Text style={styles.startButtonText}>
            {t('session.recording.toggle.start')}
          </Text>
        </Pressable>
      )}

      {showConsent ? (
        <View style={styles.dialog} accessibilityViewIsModal>
          <Text style={styles.dialogTitle} accessibilityRole="header">
            {t('session.recording.consent.title')}
          </Text>
          <Text style={styles.dialogBody}>
            {t('session.recording.consent.generic')}
          </Text>
          <Pressable
            style={styles.startButton}
            accessibilityRole="button"
            onPress={onConfirmStart}
          >
            <Text style={styles.startButtonText}>
              {t('session.recording.consent.confirm')}
            </Text>
          </Pressable>
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            onPress={() => setShowConsent(false)}
          >
            <Text style={styles.secondaryButtonText}>
              {t('session.recording.consent.cancel')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {error !== null ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  startButton: {
    backgroundColor: '#b00020',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  startButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  stopButton: {
    backgroundColor: '#444',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  stopButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  dialog: {
    borderWidth: 1,
    borderColor: '#b00020',
    borderRadius: 12,
    padding: 16,
    gap: 8,
    backgroundColor: '#fff5f5',
  },
  dialogTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  dialogBody: {
    fontSize: 14,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#b00020',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#b00020',
    fontSize: 15,
    fontWeight: '600',
  },
  error: {
    color: '#b00020',
    fontSize: 14,
  },
});
