import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useHealth } from '../hooks/use-health';
import { AdminNav, useOrgContext } from '../components/admin-shell';
import { ApiErrorAlert } from '../components/api-error-alert';
import { formatDateTime } from '../lib/app-config';
import { useDashboard } from '../hooks/use-dashboard';

/**
 * T057 — the composed org dashboard (feature 014, US2). The landing hub: service status +
 * (when signed in) the org-scoped counts + recent activity (the redacted 009 explorer slice)
 * + the health band + the checklist summary, each linking to its section. Read-only;
 * tenant-scoped server-side. WCAG 2.2 AA. The dashboard data loads only with an org context
 * (so the unauthenticated shell stays a pure service-status view).
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const health = useHealth();
  const org = useOrgContext();

  return (
    <main>
      <AdminNav />
      <h1>{t('app.title')}</h1>
      <p>{t('app.tagline')}</p>
      <section aria-label={t('health.label')}>
        {health.isPending ? <span>{t('health.checking')}</span> : null}
        {health.isError ? <span role="alert">{t('health.down')}</span> : null}
        {health.isSuccess ? (
          <span>{t('health.up', { time: health.data.time })}</span>
        ) : null}
      </section>
      {org !== null ? <OrgDashboard orgId={org.orgId} /> : null}
    </main>
  );
}

function OrgDashboard({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const dashboard = useDashboard(orgId);
  const data = dashboard.data;

  return (
    <section aria-label={t('dashboard.title')}>
      <h2>{t('dashboard.title')}</h2>
      {dashboard.isError ? <ApiErrorAlert error={dashboard.error} /> : null}
      {dashboard.isPending ? <p>{t('common.loading')}</p> : null}

      {data !== undefined ? (
        <>
          <section aria-label={t('dashboard.counts.title')}>
            <h3>{t('dashboard.counts.title')}</h3>
            <ul>
              <li data-testid="dashboard-count-members">
                {t('dashboard.counts.members')}: {data.counts.members}
              </li>
              <li data-testid="dashboard-count-upcoming">
                {t('dashboard.counts.upcomingMeetings')}: {data.counts.upcomingMeetings}
              </li>
              <li data-testid="dashboard-count-active">
                {t('dashboard.counts.activeMeetings')}: {data.counts.activeMeetings}
              </li>
              <li data-testid="dashboard-count-recordings">
                {t('dashboard.counts.recordings')}: {data.counts.recordings}
              </li>
              <li data-testid="dashboard-count-compliance">
                {t('dashboard.counts.openComplianceItems')}: {data.counts.openComplianceItems}
              </li>
            </ul>
          </section>

          <section aria-label={t('dashboard.healthTitle')}>
            <h3>{t('dashboard.healthTitle')}</h3>
            <p data-testid="dashboard-health">
              {t('compliance.score', { score: data.health.score })} ·{' '}
              {t(`compliance.band.${data.health.band}`)}
            </p>
            <p data-testid="dashboard-checklist-summary">
              {t('dashboard.checklistSummary', {
                pass: data.checklistSummary.pass,
                attention: data.checklistSummary.attention,
              })}
            </p>
            <Link to="/compliance">{t('dashboard.viewCompliance')}</Link>
          </section>

          <section aria-label={t('dashboard.activity.title')}>
            <h3>{t('dashboard.activity.title')}</h3>
            {data.recentActivity.length === 0 ? (
              <p>{t('dashboard.activity.empty')}</p>
            ) : (
              <table data-testid="dashboard-activity-table">
                <thead>
                  <tr>
                    <th>{t('dashboard.activity.columns.action')}</th>
                    <th>{t('dashboard.activity.columns.actor')}</th>
                    <th>{t('dashboard.activity.columns.time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentActivity.map((event) => (
                    <tr key={event.id} data-testid={`dashboard-activity-${event.id}`}>
                      <td>{event.action}</td>
                      <td>{event.actor.displayName ?? event.actor.kind ?? '—'}</td>
                      <td>{formatDateTime(event.createdAt, i18n.language)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
