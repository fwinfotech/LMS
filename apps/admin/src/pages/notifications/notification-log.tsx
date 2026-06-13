import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { formatDateTime } from '../../lib/app-config';
import {
  useNotificationLog,
  useNotificationLogEntry,
} from '../../hooks/use-notification-log';

const KINDS = [
  'MEETING_REMINDER',
  'MEETING_CANCELLED',
  'MEETING_RESCHEDULED',
  'SOMEONE_WAITING',
  'RECORDING_STARTED',
  'NO_SHOW_FOLLOW_UP',
  'FEEDBACK_REQUEST',
  'CERTIFICATE_READY',
  'BILLING_TRIAL_CONVERTED',
  'BILLING_TRIAL_LAPSED',
  'BILLING_PAYMENT_FAILED',
  'BILLING_PAYMENT_RECEIPT',
  'BILLING_SUBSCRIPTION_CANCELLED',
];
const STATUSES = ['RENDERED', 'SENT', 'DEDUPED', 'SUPPRESSED', 'DELIVERED', 'BOUNCED', 'FAILED'];

/**
 * T073 — the tenant-scoped delivery-log table (US6/FR-030). Columns: kind/channel/locale/
 * status/dedupeKey/recipientRef/time + filters + cursor paging + a single-entry rendered-
 * content view. Read-only for everyone (Owner/Admin/Auditor) — NO author/trigger/resend
 * control. Generated-client only; accessible.
 */
export function NotificationLogPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();

  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [openId, setOpenId] = useState<string | null>(null);

  const log = useNotificationLog(
    org?.orgId ?? null,
    {
      ...(kind !== '' ? { kind } : {}),
      ...(status !== '' ? { status } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    },
    { enabled: org !== null },
  );
  const entry = useNotificationLogEntry(org?.orgId ?? null, openId, {
    enabled: org !== null && openId !== null,
  });

  if (org === null) return <SignInGate />;
  const items = log.data?.items ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('notification.log.title')}</h1>
      <p>{t('notification.log.intro')}</p>

      <form aria-label={t('notification.log.title')}>
        <label htmlFor="filter-kind">{t('notification.log.filterKind')}</label>
        <select
          id="filter-kind"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setCursor(undefined);
          }}
          data-testid="log-filter-kind"
        >
          <option value="">{t('notification.log.allKinds')}</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <label htmlFor="filter-status">{t('notification.log.filterStatus')}</label>
        <select
          id="filter-status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setCursor(undefined);
          }}
          data-testid="log-filter-status"
        >
          <option value="">{t('notification.log.allStatuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </form>

      {log.isError ? <ApiErrorAlert error={log.error} /> : null}
      {log.isPending ? <p>{t('common.loading')}</p> : null}
      {log.isSuccess && items.length === 0 ? <p>{t('notification.log.empty')}</p> : null}

      {items.length > 0 ? (
        <table data-testid="notification-log-table">
          <thead>
            <tr>
              <th>{t('notification.log.columns.kind')}</th>
              <th>{t('notification.log.columns.channel')}</th>
              <th>{t('notification.log.columns.locale')}</th>
              <th>{t('notification.log.columns.status')}</th>
              <th>{t('notification.log.columns.recipient')}</th>
              <th>{t('notification.log.columns.dedupeKey')}</th>
              <th>{t('notification.log.columns.time')}</th>
              <th>{t('notification.log.columns.view')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} data-testid={`log-row-${i.id}`}>
                <td>{i.kind}</td>
                <td>{i.channel}</td>
                <td>{i.locale}</td>
                <td>{i.status}</td>
                <td>{i.recipientDisplayName ?? i.recipientRef}</td>
                <td>{i.dedupeKey}</td>
                <td>{formatDateTime(i.createdAt, i18n.language)}</td>
                <td>
                  <button
                    type="button"
                    onClick={() => setOpenId(i.id)}
                    data-testid={`log-view-${i.id}`}
                  >
                    {t('notification.log.columns.view')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {log.data?.nextCursor !== null && log.data?.nextCursor !== undefined ? (
        <button
          type="button"
          onClick={() => setCursor(log.data?.nextCursor ?? undefined)}
          data-testid="log-next"
        >
          {t('notification.log.next')}
        </button>
      ) : null}

      {openId !== null && entry.data !== undefined ? (
        <section aria-label="entry" data-testid="log-entry-detail">
          <h2>{entry.data.kind}</h2>
          <p>
            <strong>{t('notification.log.detail.subject')}:</strong>{' '}
            {entry.data.renderedSubject ?? '—'}
          </p>
          <p>
            <strong>{t('notification.log.detail.body')}:</strong>{' '}
            {entry.data.renderedBody ?? '—'}
          </p>
          {entry.data.reason !== null ? (
            <p>
              <strong>{t('notification.log.detail.reason')}:</strong> {entry.data.reason}
            </p>
          ) : null}
          <button type="button" onClick={() => setOpenId(null)}>
            {t('notification.log.detail.close')}
          </button>
        </section>
      ) : null}
    </main>
  );
}
