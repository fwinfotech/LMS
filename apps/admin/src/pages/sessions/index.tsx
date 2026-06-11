import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { apiErrorStatus } from '../../lib/api-error';
import { useSessionRoster } from '../../hooks/use-session-roster';

/**
 * T068 — staff observation surface (US4/US3). A read-only live roster +
 * per-participant connection quality + active room mode for an owned meeting.
 * Server-authoritative: HOST own-meeting scope + tenant isolation yield a 404 for
 * a foreign / not-own meeting (rendered as a not-found notice). i18n + WCAG: an
 * ARIA live region announces roster changes; quality has a non-color textual cue.
 */
export function AdminSessionsPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const { meetingId } = useParams<{ meetingId: string }>();
  const roster = useSessionRoster(org?.orgId ?? null, meetingId ?? null);

  if (org === null) return <SignInGate />;

  if (roster.isError) {
    if (apiErrorStatus(roster.error) === 404) {
      return (
        <main>
          <AdminNav />
          <h1>{t('sessions.title')}</h1>
          <p role="alert">{t('sessions.notFound')}</p>
        </main>
      );
    }
    return (
      <main>
        <AdminNav />
        <h1>{t('sessions.title')}</h1>
        <ApiErrorAlert error={roster.error} />
      </main>
    );
  }

  const data = roster.data;

  return (
    <main>
      <AdminNav />
      <h1>{t('sessions.title')}</h1>
      {data === undefined ? (
        <p role="status">{t('sessions.loading')}</p>
      ) : (
        <>
          <p>
            {t('sessions.mode')}: {t(`sessions.modeName.${data.mode}`)}
          </p>
          <h2>{t('sessions.rosterHeading', { n: data.connectedCount })}</h2>
          {data.roster.length === 0 ? (
            <p>{t('sessions.empty')}</p>
          ) : (
            <ul aria-live="polite">
              {data.roster.map((entry) => (
                <li key={entry.participantId}>
                  <span>{entry.displayName}</span>
                  <span>{t(`sessions.role.${entry.role}`)}</span>
                  <span>
                    {t('sessions.quality')}: {t(`sessions.qualityLevel.${entry.qualityLevel}`)}
                  </span>
                  <span>
                    {entry.micMuted ? t('sessions.muted') : t('sessions.unmuted')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
