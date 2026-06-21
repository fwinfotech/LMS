import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { getStoredGuestToken } from '../../hooks/use-guest';
import { useMyAttendance } from '../../hooks/use-attendance';

/**
 * T090/T093 — the participant self-view (US1, FR-033). Shows ONLY the caller's own
 * attendance record + own certificate (verify link) for a session — never another
 * participant's. The session token is the stored guest/session token (or a ?token= param);
 * the server returns only the caller's record (own-scope). Verdict shown as explicit text.
 */
export function MyAttendancePage() {
  const { t } = useTranslation();
  const { mediaSessionId } = useParams<'mediaSessionId'>();
  const [params] = useSearchParams();
  const token = params.get('token') ?? getStoredGuestToken();

  const me = useMyAttendance(token, mediaSessionId ?? null, {
    enabled: token !== null && mediaSessionId !== undefined,
  });

  return (
    <main>
      <h1>{t('attendance.self.title')}</h1>

      {me.isLoading ? (
        <p>{t('attendance.self.loading')}</p>
      ) : me.data === undefined ? (
        <p data-testid="attendance-self-empty">{t('attendance.self.notFound')}</p>
      ) : (
        <dl data-testid="attendance-self">
          <dt>{t('attendance.self.credited')}</dt>
          <dd data-testid="attendance-self-credited">
            {t('attendance.self.minutes', { count: me.data.creditedMinutes })}
          </dd>
          <dt>{t('attendance.self.verdict')}</dt>
          <dd data-testid="attendance-self-verdict">
            {t(`attendance.verdict.${me.data.effectiveVerdict}`)}
          </dd>
          {me.data.certificate !== null && me.data.certificate !== undefined && (
            <>
              <dt>{t('attendance.self.certificate')}</dt>
              <dd data-testid="attendance-self-certificate">
                {me.data.certificate.status}
              </dd>
            </>
          )}
        </dl>
      )}
    </main>
  );
}
