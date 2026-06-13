import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { formatDateTime } from '../../lib/app-config';
import {
  useDiagnosticsHealth,
  useDiagnosticsTimeline,
} from '../../hooks/use-diagnostics';

/**
 * T055 — the read-only support diagnostics surface (feature 014, US3). Operational health
 * (component statuses with text + icon, not color alone) + a session-timeline viewer keyed
 * by sessionRef rendering the SUPPORT-redacted sequence/metadata (bodies/files/media are
 * already absent from the API). No write controls — read-only. WCAG 2.2 AA.
 */

const STATUS_ICON: Record<'UP' | 'DEGRADED' | 'DOWN', string> = {
  UP: '●',
  DEGRADED: '◐',
  DOWN: '○',
};

export function DiagnosticsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [sessionInput, setSessionInput] = useState('');
  const [sessionRef, setSessionRef] = useState<string | null>(null);

  const health = useDiagnosticsHealth(org?.orgId ?? null, { enabled: org !== null });
  const timeline = useDiagnosticsTimeline(org?.orgId ?? null, sessionRef, {
    enabled: org !== null && sessionRef !== null,
  });

  if (org === null) return <SignInGate />;
  const components = health.data?.components ?? [];
  const timelineItems = timeline.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('diagnostics.title')}</h1>
      <p>{t('diagnostics.intro')}</p>

      <section aria-label={t('diagnostics.health.title')}>
        <h2>{t('diagnostics.health.title')}</h2>
        {health.isError ? <ApiErrorAlert error={health.error} /> : null}
        {health.isPending ? <p>{t('common.loading')}</p> : null}
        {health.data !== undefined ? (
          <>
            <p>
              {t('diagnostics.health.checkedAt', {
                time: formatDateTime(health.data.checkedAt, i18n.language),
              })}
            </p>
            <table data-testid="diagnostics-health-table">
              <thead>
                <tr>
                  <th>{t('diagnostics.health.component')}</th>
                  <th>{t('diagnostics.health.status')}</th>
                  <th>{t('diagnostics.health.detail')}</th>
                </tr>
              </thead>
              <tbody>
                {components.map((c) => (
                  <tr key={c.name} data-testid={`diagnostics-component-${c.name}`}>
                    <td>{c.name}</td>
                    <td>
                      <span aria-hidden="true">{STATUS_ICON[c.status]} </span>
                      {t(`diagnostics.componentStatus.${c.status}`)}
                    </td>
                    <td>{c.detail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}
      </section>

      <section aria-label={t('diagnostics.timeline.title')}>
        <h2>{t('diagnostics.timeline.title')}</h2>
        <p>{t('diagnostics.timeline.intro')}</p>
        <p>{t('diagnostics.timeline.redactedNote')}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSessionRef(sessionInput.trim() === '' ? null : sessionInput.trim());
          }}
        >
          <label htmlFor="session-ref">{t('diagnostics.timeline.sessionRef')}</label>
          <input
            id="session-ref"
            type="text"
            value={sessionInput}
            onChange={(e) => setSessionInput(e.target.value)}
            data-testid="diagnostics-session-input"
          />
          <button type="submit" data-testid="diagnostics-timeline-load">
            {t('diagnostics.timeline.load')}
          </button>
        </form>

        {timeline.isError ? <ApiErrorAlert error={timeline.error} /> : null}
        {timeline.isPending && sessionRef !== null ? (
          <p>{t('common.loading')}</p>
        ) : null}
        {timeline.isSuccess && timelineItems.length === 0 ? (
          <p>{t('diagnostics.timeline.empty')}</p>
        ) : null}
        {timelineItems.length > 0 ? (
          <table data-testid="diagnostics-timeline-table">
            <thead>
              <tr>
                <th>{t('diagnostics.timeline.columns.sequence')}</th>
                <th>{t('diagnostics.timeline.columns.action')}</th>
                <th>{t('diagnostics.timeline.columns.actor')}</th>
                <th>{t('diagnostics.timeline.columns.time')}</th>
              </tr>
            </thead>
            <tbody>
              {timelineItems.map((item) => (
                <tr key={item.id} data-testid={`diagnostics-timeline-row-${item.sequence}`}>
                  <td>{item.sequence}</td>
                  <td>{item.action}</td>
                  <td>{item.actor.displayName ?? item.actor.kind ?? '—'}</td>
                  <td>{formatDateTime(item.createdAt, i18n.language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </main>
  );
}
