import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRecordingState, useStartRecording, useStopRecording } from '../../hooks/use-recording';
import { apiErrorCode } from '../../lib/api-error';

/**
 * T065 — the host-only record toggle + consent-prompt flow (US1/US2). Shown ONLY to
 * the host (`canRecord`); keyboard-operable. On start it surfaces the niche-aware
 * recording-consent NOTICE (the `consentNoticeKey` from the room recording-state)
 * before committing the start; on `CONSENT_NOT_SATISFIED` it shows "recording cannot
 * start until consent is satisfied"; on `RECORDING_NOT_PERMITTED` the toggle is
 * disabled (the server re-checks — never UI-only). The indicator (rendered
 * separately for ALL participants) flips from the committed `recording_state`
 * broadcast. All strings are `session.recording.*` i18n keys (en + hi).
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
  const consentKey = state.data?.consentNoticeKey ?? 'session.recording.consent.generic';

  const onStartClick = (): void => {
    setError(null);
    // Surface the consent notice BEFORE committing the start (US2).
    setShowConsent(true);
  };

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
    <div className="recording-controls" data-testid="recording-controls">
      {active ? (
        <button
          type="button"
          onClick={onStop}
          disabled={stop.isPending}
          data-testid="recording-stop"
        >
          {t('session.recording.toggle.stop')}
        </button>
      ) : (
        <button
          type="button"
          onClick={onStartClick}
          disabled={start.isPending}
          data-testid="recording-start"
        >
          {t('session.recording.toggle.start')}
        </button>
      )}

      {showConsent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('session.recording.consent.title')}
          data-testid="recording-consent"
        >
          <p>{t(consentKey)}</p>
          <button type="button" onClick={onConfirmStart} data-testid="recording-consent-confirm">
            {t('session.recording.consent.confirm')}
          </button>
          <button
            type="button"
            onClick={() => setShowConsent(false)}
            data-testid="recording-consent-cancel"
          >
            {t('session.recording.consent.cancel')}
          </button>
        </div>
      )}

      {error !== null && (
        <p role="alert" data-testid="recording-error">
          {error}
        </p>
      )}
    </div>
  );
}
