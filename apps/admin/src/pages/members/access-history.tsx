import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AuditEventItems } from '../../components/audit-event-list';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

/**
 * T101 — per-member access history (SC-010's two-minute lookup):
 * the `targetAccountId`-filtered identity-event timeline (invite → role
 * changes → revocation → MFA/lockout), newest first.
 */
export function AccessHistoryPage() {
  const { t } = useTranslation();
  const { membershipId } = useParams<'membershipId'>();
  const org = useOrgContext();

  const members = useQuery({
    queryKey: ['members', org?.orgId, 'directory'],
    enabled: org !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/members', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: { limit: 100 },
          },
        }),
      ),
  });

  const member =
    members.data?.items.find((item) => item.id === membershipId) ?? null;

  const events = useInfiniteQuery({
    queryKey: ['audit-events', org?.orgId, 'member', member?.accountId],
    enabled: org !== null && member !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/identity-events', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: {
              targetAccountId: member?.accountId ?? '',
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  if (org === null) return <SignInGate />;

  if (members.isPending) {
    return (
      <main>
        <AdminNav />
        <h1>{t('accessHistory.title')}</h1>
        <p>{t('common.loading')}</p>
      </main>
    );
  }

  if (member === null) {
    return (
      <main>
        <AdminNav />
        <h1>{t('accessHistory.title')}</h1>
        <ApiErrorAlert error={members.error} />
        {members.isSuccess ? (
          <p role="alert">{t('memberDetail.notFound')}</p>
        ) : null}
      </main>
    );
  }

  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <AdminNav />
      <h1>
        {t('accessHistory.title')}: {member.displayName}
      </h1>
      <p>{t('accessHistory.intro')}</p>
      <p>
        <Link to={`/members/${member.id}`}>{t('accessHistory.back')}</Link>
      </p>

      {events.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={events.error} />
      {events.isSuccess && items.length === 0 ? (
        <p>{t('audit.empty')}</p>
      ) : null}
      {items.length > 0 ? <AuditEventItems items={items} /> : null}
      {events.hasNextPage ? (
        <button
          type="button"
          disabled={events.isFetchingNextPage}
          onClick={() => void events.fetchNextPage()}
        >
          {t('common.loadMore')}
        </button>
      ) : null}
    </main>
  );
}
