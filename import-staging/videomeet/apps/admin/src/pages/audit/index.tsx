import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AuditEventItems } from '../../components/audit-event-list';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import {
  downloadJson,
  useAuditEvents,
  useAuditExport,
  type AuditFilters,
} from '../../hooks/use-audit';

const EMPTY: AuditFilters = {
  action: '',
  actorAccountId: '',
  actorGuestId: '',
  sessionRef: '',
  meetingRef: '',
  from: '',
  to: '',
};

/**
 * Feature 009 — the cross-feature audit explorer (the in-place upgrade of the
 * identity-only page): filterable by action / actor / guest / session / meeting /
 * date; each item shows the chain `sequence`; one-click filtered Export. Reads via
 * the generated client only (Article XIX); redaction is server-enforced.
 */
export function AuditPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [draft, setDraft] = useState<AuditFilters>(EMPTY);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY);
  const [exportEnabled, setExportEnabled] = useState(false);

  const events = useAuditEvents(org?.orgId ?? null, filters);
  const exportQuery = useAuditExport(org?.orgId ?? null, filters, {
    enabled: exportEnabled,
  });

  if (org === null) return <SignInGate />;

  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  if (exportEnabled && exportQuery.isSuccess && exportQuery.data !== undefined) {
    downloadJson('audit-events.json', exportQuery.data);
    setExportEnabled(false);
  }

  return (
    <main>
      <AdminNav />
      <h1>{t('audit.explorerTitle')}</h1>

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
            value={draft.action ?? ''}
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
          />
          <p id="audit-action-hint">{t('audit.actionHint')}</p>
        </div>
        <div>
          <label htmlFor="audit-actor">{t('audit.actorAccountId')}</label>
          <input
            id="audit-actor"
            type="text"
            value={draft.actorAccountId ?? ''}
            onChange={(e) => setDraft({ ...draft, actorAccountId: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="audit-guest">{t('audit.actorGuestId')}</label>
          <input
            id="audit-guest"
            type="text"
            value={draft.actorGuestId ?? ''}
            onChange={(e) => setDraft({ ...draft, actorGuestId: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="audit-session">{t('audit.sessionRef')}</label>
          <input
            id="audit-session"
            type="text"
            value={draft.sessionRef ?? ''}
            onChange={(e) => setDraft({ ...draft, sessionRef: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="audit-meeting">{t('audit.meetingRef')}</label>
          <input
            id="audit-meeting"
            type="text"
            value={draft.meetingRef ?? ''}
            onChange={(e) => setDraft({ ...draft, meetingRef: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="audit-from">{t('audit.from')}</label>
          <input
            id="audit-from"
            type="text"
            value={draft.from ?? ''}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="audit-to">{t('audit.to')}</label>
          <input
            id="audit-to"
            type="text"
            value={draft.to ?? ''}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
          />
        </div>
        <button type="submit">{t('audit.apply')}</button>
        <button
          type="button"
          disabled={exportEnabled && exportQuery.isFetching}
          onClick={() => setExportEnabled(true)}
        >
          {exportEnabled && exportQuery.isFetching
            ? t('audit.exporting')
            : t('audit.export')}
        </button>
      </form>

      {events.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={events.error} />
      <ApiErrorAlert error={exportQuery.error} />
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
