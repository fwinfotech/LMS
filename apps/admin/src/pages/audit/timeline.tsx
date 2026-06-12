import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AuditEventItems } from '../../components/audit-event-list';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { useSessionTimeline } from '../../hooks/use-audit';

/**
 * Feature 009 US5 — the session timeline view (chronological, accessible,
 * redaction-aware). A session-ref picker queries the timeline; events render as a
 * single ordered narrative via the redaction-aware AuditEventItems. WCAG 2.2 AA:
 * the list is keyboard-navigable and each item shows its chain position (order is
 * NOT conveyed by color alone). A support viewer sees metadata without bodies.
 */
export function AuditTimelinePage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [draft, setDraft] = useState('');
  const [sessionRef, setSessionRef] = useState<string | null>(null);

  const timeline = useSessionTimeline(org?.orgId ?? null, sessionRef);

  if (org === null) return <SignInGate />;

  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('audit.timeline.title')}</h1>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSessionRef(draft === '' ? null : draft);
        }}
      >
        <div>
          <label htmlFor="timeline-session">
            {t('audit.timeline.sessionRefLabel')}
          </label>
          <input
            id="timeline-session"
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <button type="submit">{t('audit.timeline.load')}</button>
      </form>

      {timeline.isPending && sessionRef !== null ? (
        <p>{t('common.loading')}</p>
      ) : null}
      <ApiErrorAlert error={timeline.error} />
      {timeline.isSuccess && items.length === 0 ? (
        <p>{t('audit.timeline.empty')}</p>
      ) : null}
      {items.length > 0 ? <AuditEventItems items={items} /> : null}
      {timeline.hasNextPage ? (
        <button
          type="button"
          disabled={timeline.isFetchingNextPage}
          onClick={() => void timeline.fetchNextPage()}
        >
          {t('common.loadMore')}
        </button>
      ) : null}
    </main>
  );
}
