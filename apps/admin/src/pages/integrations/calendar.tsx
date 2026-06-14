import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { roleHasPermission, z } from '@repo/shared';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { formatDateTime } from '../../lib/app-config';
import {
  useCalendarConnections,
  useConnectCalendar,
  useDisconnectCalendar,
} from '../../hooks/use-calendar-connections';

/**
 * T059 — the admin calendar-connection surface (F019/US3). Connect (provider select
 * + optional account label) / list / disconnect, with the mock/no-live note (no live
 * OAuth in this build). Typed errors (CALENDAR_ALREADY_CONNECTED,
 * CALENDAR_NOT_CONNECTED) surface via the localized ApiErrorAlert. Status is conveyed
 * by TEXT (WCAG 2.2 AA); authorization is always server-side.
 */

const connectSchema = z.object({
  provider: z.enum(['GOOGLE', 'MICROSOFT']),
  accountLabel: z.string(),
});

type ConnectFormValues = z.infer<typeof connectSchema>;

export function CalendarPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();

  const list = useCalendarConnections(org?.orgId ?? null, { enabled: org !== null });
  const connect = useConnectCalendar(org?.orgId ?? '');
  const disconnect = useDisconnectCalendar(org?.orgId ?? '');

  const { register, handleSubmit, reset, formState: { isSubmitting } } =
    useForm<ConnectFormValues>({
      resolver: zodResolver(connectSchema),
      defaultValues: { provider: 'GOOGLE', accountLabel: '' },
    });

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'integration:manage');
  const canRead = roleHasPermission(org.role, 'integration:read');
  const items = list.data?.items ?? [];

  const onConnect = (values: ConnectFormValues): void => {
    connect.mutate(
      {
        provider: values.provider,
        ...(values.accountLabel.trim() !== ''
          ? { accountLabel: values.accountLabel.trim() }
          : {}),
      },
      { onSuccess: () => reset() },
    );
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('integrations.calendar.title')}</h1>
      <p>{t('integrations.calendar.intro')}</p>
      <p role="note" data-testid="calendar-mock-note">
        {t('integrations.calendar.mockNote')}
      </p>
      {!canManage && canRead && <p>{t('integrations.calendar.readOnlyNote')}</p>}

      {canManage && (
        <section aria-label={t('integrations.calendar.connectHeading')}>
          <h2>{t('integrations.calendar.connectHeading')}</h2>
          {connect.isError && <ApiErrorAlert error={connect.error} />}
          <form noValidate onSubmit={handleSubmit(onConnect)} data-testid="calendar-connect-form">
            <div>
              <label htmlFor="cal-provider">{t('integrations.calendar.provider')}</label>
              <select id="cal-provider" {...register('provider')}>
                <option value="GOOGLE">{t('integrations.calendar.providerGoogle')}</option>
                <option value="MICROSOFT">
                  {t('integrations.calendar.providerMicrosoft')}
                </option>
              </select>
            </div>
            <div>
              <label htmlFor="cal-label">{t('integrations.calendar.accountLabel')}</label>
              <input id="cal-label" type="text" {...register('accountLabel')} />
            </div>
            <button
              type="submit"
              disabled={isSubmitting || connect.isPending}
              data-testid="calendar-connect-submit"
            >
              {connect.isPending
                ? t('integrations.calendar.connecting')
                : t('integrations.calendar.connect')}
            </button>
          </form>
        </section>
      )}

      {disconnect.isError && <ApiErrorAlert error={disconnect.error} />}

      {list.isError ? (
        <ApiErrorAlert error={list.error} />
      ) : list.isLoading ? (
        <p>{t('integrations.calendar.loading')}</p>
      ) : items.length === 0 ? (
        <p>{t('integrations.calendar.empty')}</p>
      ) : (
        <table data-testid="calendar-table">
          <thead>
            <tr>
              <th>{t('integrations.calendar.columns.provider')}</th>
              <th>{t('integrations.calendar.columns.accountLabel')}</th>
              <th>{t('integrations.calendar.columns.status')}</th>
              <th>{t('integrations.calendar.columns.createdAt')}</th>
              <th>{t('integrations.calendar.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((conn) => (
              <tr key={conn.id} data-testid={`calendar-row-${conn.id}`}>
                <td>
                  {conn.provider === 'GOOGLE'
                    ? t('integrations.calendar.providerGoogle')
                    : t('integrations.calendar.providerMicrosoft')}
                </td>
                <td>{conn.accountLabel ?? t('integrations.calendar.noLabel')}</td>
                <td data-testid={`calendar-status-${conn.id}`}>
                  {t(`integrations.calendar.status.${conn.status}`)}
                </td>
                <td>{formatDateTime(conn.createdAt, i18n.language)}</td>
                <td>
                  <button
                    type="button"
                    disabled={
                      !canManage || conn.status !== 'CONNECTED' || disconnect.isPending
                    }
                    onClick={() => disconnect.mutate(conn.id)}
                    data-testid={`calendar-disconnect-${conn.id}`}
                  >
                    {t('integrations.calendar.disconnect')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
