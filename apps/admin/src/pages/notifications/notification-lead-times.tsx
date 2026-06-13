import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  useReminderLeadTimes,
  useUpdateReminderLeadTimes,
} from '../../hooks/use-notification-lead-times';

/**
 * T072 — the org reminder lead-time editor (US3/FR-029). Edits the org set (minutes
 * before start) over the shared OrgMeetingDefaults column; shows the vertical-default
 * hint + bounds; surfaces 422 INVALID_LEAD_TIME. Generated-client only; accessible.
 */
export function NotificationLeadTimesPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const canManage = org !== null && (org.role === 'OWNER' || org.role === 'ADMIN');

  const leadTimes = useReminderLeadTimes(org?.orgId ?? null, { enabled: org !== null });
  const update = useUpdateReminderLeadTimes(org?.orgId ?? '');

  const [value, setValue] = useState('');
  useEffect(() => {
    if (leadTimes.data !== undefined) {
      setValue(leadTimes.data.offsetsMinutes.join(', '));
    }
  }, [leadTimes.data]);

  if (org === null) return <SignInGate />;

  function save(e: React.FormEvent): void {
    e.preventDefault();
    const offsetsMinutes = value
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    update.mutate({ offsetsMinutes });
  }

  const data = leadTimes.data;

  return (
    <main>
      <AdminNav />
      <h1>{t('notification.leadTimes.title')}</h1>
      <p>{t('notification.leadTimes.intro')}</p>

      {leadTimes.isError ? <ApiErrorAlert error={leadTimes.error} /> : null}
      {update.isError ? <ApiErrorAlert error={update.error} /> : null}
      {leadTimes.isPending ? <p>{t('common.loading')}</p> : null}

      {data !== undefined ? (
        <>
          <p>
            {t('notification.leadTimes.verticalDefault', {
              values: data.verticalDefaultMinutes.join(', '),
            })}
          </p>
          <p>
            {t('notification.leadTimes.bounds', {
              min: data.minMinutes,
              max: data.maxMinutes,
              count: data.maxCount,
            })}
          </p>
          <form onSubmit={save}>
            <label htmlFor="lead-times">{t('notification.leadTimes.label')}</label>
            <input
              id="lead-times"
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={!canManage}
              data-testid="lead-times-input"
            />
            {canManage ? (
              <button type="submit" data-testid="lead-times-save">
                {t('notification.leadTimes.save')}
              </button>
            ) : null}
          </form>
          {update.isSuccess ? (
            <p role="status">{t('notification.leadTimes.saved')}</p>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
