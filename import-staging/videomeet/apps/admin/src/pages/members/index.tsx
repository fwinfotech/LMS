import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

type MemberStatus = 'ACTIVE' | 'REVOKED';

/**
 * T058 — member directory (US2-AS4): roster with role/status/MFA badges,
 * status filter, cursor pagination. A Participant's 403 renders as a typed
 * not-permitted state.
 */
export function MembersPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [statusFilter, setStatusFilter] = useState<MemberStatus | ''>('');

  const list = useInfiniteQuery({
    queryKey: ['members', org?.orgId, statusFilter],
    enabled: org !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/members', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: {
              ...(statusFilter === '' ? {} : { status: statusFilter }),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  if (org === null) return <SignInGate />;

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('members.title')}</h1>

      <label htmlFor="member-status-filter">{t('members.statusFilter')}</label>
      <select
        id="member-status-filter"
        value={statusFilter}
        onChange={(event) =>
          setStatusFilter(event.target.value as MemberStatus | '')
        }
      >
        <option value="">{t('members.statusAll')}</option>
        <option value="ACTIVE">{t('members.status.ACTIVE')}</option>
        <option value="REVOKED">{t('members.status.REVOKED')}</option>
      </select>

      {list.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={list.error} />
      {list.isSuccess && items.length === 0 ? (
        <p>{t('members.empty')}</p>
      ) : null}

      {items.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">{t('invitations.email')}</th>
              <th scope="col">{t('memberDetail.role')}</th>
              <th scope="col">{t('members.statusFilter')}</th>
              <th scope="col">{t('members.mfaColumn')}</th>
              <th scope="col">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((member) => (
              <tr key={member.id}>
                <td>
                  {member.displayName} ({member.email})
                </td>
                <td>{t(`roles.${member.role}`)}</td>
                <td>{t(`members.status.${member.status}`)}</td>
                <td>
                  {member.mfaEnabled
                    ? t('members.mfaBadge')
                    : t('members.noMfaBadge')}
                </td>
                <td>
                  <Link to={`/members/${member.id}`}>
                    {t('members.detailLink')}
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
