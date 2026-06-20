import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorCode } from '../../lib/api-error';
import {
  useRequiredSteps,
  useSatisfyRequiredStep,
  type MeetingRequiredStepDto,
  type RequiredStepTypeDto,
} from '../../hooks/use-required-steps';

/**
 * T059 — the host's in-session required-step checklist (US2). Lists the meeting's
 * template-required steps with each step's status shown as a NON-COLOR indicator
 * (an icon glyph + a text label, WCAG 2.2 AA — never color alone) and a "mark
 * satisfied" action for host/staff. Enforcement is server-authoritative: a satisfy
 * that the backing verdict refuses surfaces the localized 403
 * `REQUIRED_STEP_BYPASS_DENIED` reason (a step cannot be silently skipped) and a
 * gated action elsewhere surfaces the 409 `REQUIRED_STEP_NOT_SATISFIED` reason —
 * both as localized text, never a raw error. All strings are `templates.checklist.*`
 * i18n keys (en + hi). Shown only to host/staff (`canManage`); read-only otherwise.
 */

/** Maps a step type to its localized label key. */
function stepLabelKey(step: RequiredStepTypeDto): string {
  const map: Record<RequiredStepTypeDto, string> = {
    INTAKE: 'templates.requiredStep.intake',
    CONSENT: 'templates.requiredStep.consent',
    IDENTITY_CHECK: 'templates.requiredStep.identityCheck',
    ATTENDANCE: 'templates.requiredStep.attendance',
    CERTIFICATE: 'templates.requiredStep.certificate',
    // Feature 031 — tele-therapy crisis safety required steps.
    LOCATION: 'templates.requiredStep.location',
    EMERGENCY_CONTACT: 'templates.requiredStep.emergencyContact',
  };
  return map[step];
}

/** A non-color status glyph (icon + text, never color alone). */
function statusGlyph(status: MeetingRequiredStepDto['status']): string {
  switch (status) {
    case 'SATISFIED':
      return '✓';
    case 'BLOCKED':
      return '✕';
    default:
      return '○';
  }
}

export function RequiredStepsChecklist({
  sessionToken,
  meetingId,
  canManage,
  enabled = true,
}: {
  sessionToken: string | null;
  meetingId: string;
  /** The server signal that the caller may satisfy steps (host/staff). */
  canManage: boolean;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const steps = useRequiredSteps(sessionToken, meetingId, { enabled });
  const satisfy = useSatisfyRequiredStep(meetingId);
  const [error, setError] = useState<string | null>(null);

  if (sessionToken === null) {
    return (
      <section aria-label={t('templates.checklist.title')}>
        <h2>{t('templates.checklist.title')}</h2>
        <p>{t('templates.checklist.signInRequired')}</p>
      </section>
    );
  }

  const rows = steps.data?.steps ?? [];

  const onSatisfy = (stepType: RequiredStepTypeDto): void => {
    setError(null);
    satisfy.mutate(
      { sessionToken, stepType },
      {
        onError: (err) => {
          const code = apiErrorCode(err);
          if (code === 'REQUIRED_STEP_BYPASS_DENIED') {
            setError(t('templates.checklist.blocked'));
          } else if (code === 'REQUIRED_STEP_NOT_SATISFIED') {
            setError(t('templates.checklist.notSatisfied'));
          } else {
            setError(t('templates.checklist.error'));
          }
        },
      },
    );
  };

  return (
    <section
      aria-label={t('templates.checklist.title')}
      data-testid="required-steps-checklist"
    >
      <h2>{t('templates.checklist.title')}</h2>

      {rows.length === 0 ? (
        <p>{t('templates.checklist.empty')}</p>
      ) : (
        <>
          <p>{t('templates.checklist.intro')}</p>
          <ul>
            {rows.map((row) => (
              <li key={row.stepType} data-testid={`required-step-${row.stepType}`}>
                <span aria-hidden="true">{`${statusGlyph(row.status)} `}</span>
                <span>{t(stepLabelKey(row.stepType))}</span>
                {' — '}
                <span data-testid={`required-step-status-${row.stepType}`}>
                  {t(`templates.checklist.status.${row.status}`)}
                </span>
                {canManage && row.status !== 'SATISFIED' && (
                  <button
                    type="button"
                    onClick={() => onSatisfy(row.stepType)}
                    disabled={satisfy.isPending}
                    data-testid={`required-step-satisfy-${row.stepType}`}
                  >
                    {satisfy.isPending
                      ? t('templates.checklist.satisfying')
                      : t('templates.checklist.satisfy')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {error !== null && (
        <p role="alert" data-testid="required-steps-error">
          {error}
        </p>
      )}
    </section>
  );
}
