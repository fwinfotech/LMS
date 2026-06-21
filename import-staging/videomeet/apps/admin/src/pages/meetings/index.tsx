import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminMeetingList } from '../../hooks/use-meetings';
import { formatDateTimeLocal } from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

type MeetingStatus = 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

/**
 * T087 — org-wide meeting administration (US8, R14). Uses `meeting:read:any`
 * so Owner/Admin/Auditor see every meeting in the org (not own-scoped). Times
 * render in the viewer's local zone (R2). Status filter + cursor pagination;
 * typed 403/empty/loading/error states.
 */
export function AdminMeetingsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [statusFilter, setStatusFilter] = useState<MeetingStatus | ''>('');
  const list = useAdminMeetingList(org?.orgId ?? null, statusFilter);

  if (org === null) return <SignInGate />;

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('meetings.title')}</h1>

      <label htmlFor="meeting-status-filter">
        {t('meetings.statusFilter')}
      </label>
      <select
        id="meeting-status-filter"
        value={statusFilter}
        onChange={(event) =>
          setStatusFilter(event.target.value as MeetingStatus | '')
        }
      >
        <option value="">{t('meetings.statusAll')}</option>
        {(['SCHEDULED', 'STARTED', 'ENDED', 'CANCELLED'] as const).map(
          (status) => (
            <option key={status} value={status}>
              {t(`meetings.status.${status}`)}
            </option>
          ),
        )}
      </select>

      {list.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={list.error} />
      {list.isSuccess && items.length === 0 ? (
        <p>{t('meetings.empty')}</p>
      ) : null}

      {items.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('meetings.colTitle')}</th>
              <th scope="col">{t('meetings.colType')}</th>
              <th scope="col">{t('meetings.colStatus')}</th>
              <th scope="col">{t('meetings.colNext')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((meeting) => (
              <tr key={meeting.id}>
                <td>{meeting.title}</td>
                <td>{t(`meetings.type.${meeting.type}`)}</td>
                <td>{t(`meetings.status.${meeting.status}`)}</td>
                <td>
                  {meeting.nextOccurrenceStartsAt === null
                    ? t('meetings.noNext')
                    : formatDateTimeLocal(
                        meeting.nextOccurrenceStartsAt,
                        i18n.language,
                      )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {list.hasNextPage ? (
        <button
          type="button"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('common.loadMore')}
        </button>
      ) : null}
    </main>
  );
}
