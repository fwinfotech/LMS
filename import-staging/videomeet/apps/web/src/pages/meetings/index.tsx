import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMeetingList } from '../../hooks/use-meetings';
import { formatDateTimeLocal } from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';
import {
  MeetingsNav,
  MeetingsSignInGate,
  useOrgContext,
} from '../../components/meetings-shell';

/**
 * T029 — practitioner meeting list (US2). Each row's next occurrence renders
 * in the VIEWER's local timezone with the zone indicated (R2). Typed empty/
 * loading/error states; HOST/Assistant auto-filtering happens server-side.
 */
export function MeetingsListPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const list = useMeetingList(org?.orgId ?? null);

  if (org === null) return <MeetingsSignInGate />;

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <MeetingsNav />
      <h1>{t('meetings.list.title')}</h1>
      <Link to="/meetings/create">{t('meetings.list.newCta')}</Link>

      {list.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={list.error} />

      {list.isSuccess && items.length === 0 ? (
        <p>{t('meetings.list.empty')}</p>
      ) : null}

      {items.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('meetings.list.colTitle')}</th>
              <th scope="col">{t('meetings.list.colType')}</th>
              <th scope="col">{t('meetings.list.colStatus')}</th>
              <th scope="col">{t('meetings.list.colNext')}</th>
              <th scope="col">{t('meetings.list.colActions')}</th>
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
                    ? t('meetings.list.noNext')
                    : formatDateTimeLocal(
                        meeting.nextOccurrenceStartsAt,
                        i18n.language,
                      )}
                </td>
                <td>
                  <Link to={`/meetings/${meeting.id}`}>
                    {t('meetings.list.view')}
                  </Link>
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
