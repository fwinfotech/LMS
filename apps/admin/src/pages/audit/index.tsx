import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AuditEventItems } from '../../components/audit-event-list';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

interface AuditFilters {
  action: string;
  actorAccountId: string;
  targetAccountId: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: AuditFilters = {
  action: '',
  actorAccountId: '',
  targetAccountId: '',
  from: '',
  to: '',
};

/**
 * T100 — org-scoped identity/access event review (US7): filterable by
 * action, actor, target account and date range; old/new value rendering;
 * member/guest/erased actor badges; cursor pagination (newest first).
 */
export function AuditPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_FILTERS);

  const events = useInfiniteQuery({
    queryKey: ['audit-events', org?.orgId, filters],
    enabled: org !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/audit/identity-events', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: {
              ...(filters.action === '' ? {} : { action: [filters.action] }),
              ...(filters.actorAccountId === ''
                ? {}
                : { actorAccountId: filters.actorAccountId }),
              ...(filters.targetAccountId === ''
                ? {}
                : { targetAccountId: filters.targetAccountId }),
              ...(filters.from === '' ? {} : { from: filters.from }),
              ...(filters.to === '' ? {} : { to: filters.to }),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  if (org === null) return <SignInGate />;

  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('audit.title')}</h1>

      <form
        noValidate
        aria-label={t('audit.filterTitle')}
        onSubmit={(event) => {
          event.preventDefault();
          setFilters(draft);
        }}
      >
        <div>
          <label htmlFor="audit-action">{t('audit.action')}</label>
          <input
            id="audit-action"
            type="text"
            aria-describedby="audit-action-hint"
            value={draft.action}
            onChange={(event) =>
              setDraft({ ...draft, action: event.target.value })
            }
          />
          <p id="audit-action-hint">{t('audit.actionHint')}</p>
        </div>
        <div>
          <label htmlFor="audit-actor">{t('audit.actorAccountId')}</label>
          <input
            id="audit-actor"
            type="text"
            value={draft.actorAccountId}
            onChange={(event) =>
              setDraft({ ...draft, actorAccountId: event.target.value })
            }
          />
        </div>
        <div>
          <label htmlFor="audit-target">{t('audit.targetAccountId')}</label>
          <input
            id="audit-target"
            type="text"
            value={draft.targetAccountId}
            onChange={(event) =>
              setDraft({ ...draft, targetAccountId: event.target.value })
            }
          />
        </div>
        <div>
          <label htmlFor="audit-from">{t('audit.from')}</label>
          <input
            id="audit-from"
            type="text"
            value={draft.from}
            onChange={(event) =>
              setDraft({ ...draft, from: event.target.value })
            }
          />
        </div>
        <div>
          <label htmlFor="audit-to">{t('audit.to')}</label>
          <input
            id="audit-to"
            type="text"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </div>
        <button type="submit">{t('audit.apply')}</button>
      </form>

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
