import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { useVerifyCertificate } from '../../hooks/use-attendance';

/**
 * T091/T092 — the PUBLIC certificate verify page (US6, SC-009/SC-016). Renders valid /
 * not-valid (unknown/revoked) as an explicit TEXT label + icon (never color-only, WCAG 2.2
 * AA), shows only the non-sensitive details, all strings via en + hi i18n keys. NO login
 * required — a third party (employer, accreditation body) confirms authenticity from the
 * QR/verify link alone.
 */
export function CertificateVerifyPage() {
  const { t } = useTranslation();
  const { token } = useParams<'token'>();
  const verify = useVerifyCertificate(token ?? null);

  return (
    <main>
      <h1>{t('attendance.verify.title')}</h1>

      {verify.isLoading ? (
        <p>{t('attendance.verify.loading')}</p>
      ) : verify.data === undefined ? (
        <p data-testid="verify-status" data-valid="false">
          <span aria-hidden="true">✗ </span>
          {t('attendance.verify.notValidUnknown')}
        </p>
      ) : (
        <VerifyResult result={verify.data} />
      )}
    </main>
  );
}

function VerifyResult(props: {
  result: NonNullable<ReturnType<typeof useVerifyCertificate>['data']>;
}) {
  const { t } = useTranslation();
  const r = props.result;

  if (r.status === 'VALID') {
    return (
      <section>
        <p data-testid="verify-status" data-valid="true">
          <span aria-hidden="true">✓ </span>
          <strong>{t('attendance.verify.valid')}</strong>
        </p>
        <dl>
          <dt>{t('attendance.verify.subject')}</dt>
          <dd data-testid="verify-subject">{r.subjectDisplayName ?? ''}</dd>
          {r.session !== undefined && r.session !== null && (
            <>
              <dt>{t('attendance.verify.session')}</dt>
              <dd data-testid="verify-session">
                {r.session.meetingTitle} · {r.session.sessionDate}
              </dd>
            </>
          )}
          <dt>{t('attendance.verify.date')}</dt>
          <dd data-testid="verify-date">{r.issuedAt ?? ''}</dd>
        </dl>
      </section>
    );
  }

  const message =
    r.status === 'NOT_VALID_REVOKED'
      ? t('attendance.verify.notValidRevoked')
      : t('attendance.verify.notValidUnknown');
  return (
    <section>
      <p data-testid="verify-status" data-valid="false">
        <span aria-hidden="true">✗ </span>
        <strong>{message}</strong>
      </p>
      {r.status === 'NOT_VALID_REVOKED' && r.subjectDisplayName !== undefined && (
        <dl>
          <dt>{t('attendance.verify.subject')}</dt>
          <dd data-testid="verify-subject">{r.subjectDisplayName}</dd>
          {r.revokedAt !== undefined && (
            <>
              <dt>{t('attendance.verify.revokedOn')}</dt>
              <dd data-testid="verify-revoked">{r.revokedAt}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}
