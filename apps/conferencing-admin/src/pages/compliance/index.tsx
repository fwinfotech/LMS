import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { type ChecklistItemDto, useCompliance } from '../../hooks/use-compliance';

/**
 * T056 — the health-score + compliance-readiness checklist (feature 014, US6). The
 * server-computed score + band (text, not color) and each check's PASS/ATTENTION state with
 * a non-color cue (icon + label), its i18n explanation, and a remediation link routing to
 * the relevant console section (FR-024). WCAG 2.2 AA; read-only.
 */

const ITEM_ICON: Record<'PASS' | 'ATTENTION', string> = {
  PASS: '✓',
  ATTENTION: '!',
};

export function CompliancePage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const compliance = useCompliance(org?.orgId ?? null, { enabled: org !== null });

  if (org === null) return <SignInGate />;
  const data = compliance.data;

  return (
    <main>
      <AdminNav />
      <h1>{t('compliance.title')}</h1>
      <p>{t('compliance.intro')}</p>

      {compliance.isError ? <ApiErrorAlert error={compliance.error} /> : null}
      {compliance.isPending ? <p>{t('common.loading')}</p> : null}

      {data !== undefined ? (
        <>
          <section aria-label={t('compliance.bandLabel')}>
            <p data-testid="compliance-score">
              {t('compliance.score', { score: data.health.score })}
            </p>
            <p data-testid="compliance-band">
              {t('compliance.bandLabel')}: {t(`compliance.band.${data.health.band}`)}
            </p>
          </section>

          <section aria-label={t('compliance.checklist.title')}>
            <h2>{t('compliance.checklist.title')}</h2>
            <p>
              {t('compliance.checklist.summary', {
                pass: data.checklist.summary.pass,
                attention: data.checklist.summary.attention,
              })}
            </p>
            <ul>
              {data.checklist.items.map((item) => (
                <ChecklistRow key={item.id} item={item} />
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </main>
  );
}

function ChecklistRow({ item }: { item: ChecklistItemDto }) {
  const { t } = useTranslation();
  return (
    <li data-testid={`compliance-item-${item.id}`}>
      <span data-testid={`compliance-status-${item.id}`}>
        <span aria-hidden="true">{ITEM_ICON[item.status]} </span>
        {t(`compliance.itemStatus.${item.status}`)}
      </span>{' '}
      <span>{t(item.explanationKey)}</span>{' '}
      {item.status === 'ATTENTION' ? (
        <Link to={item.remediationSection} data-testid={`compliance-remediation-${item.id}`}>
          {t('compliance.remediation')}
        </Link>
      ) : null}
    </li>
  );
}
