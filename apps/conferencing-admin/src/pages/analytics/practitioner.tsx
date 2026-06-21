import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { AnalyticsReportView } from '../../components/analytics/analytics-report-view';
import { ExportButton } from '../../components/analytics/export-button';
import { RangeFilter } from '../../components/analytics/range-filter';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { type RangeParams, usePractitionerAnalytics } from '../../hooks/use-analytics';

/**
 * Practitioner own-scope dashboard (US2). A HOST sees its own scope; Owner/Admin may name a host
 * (the server enforces the scope — a HOST naming another host is 403). Reuses ChartWithTable.
 */
export function AnalyticsPractitionerPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [range, setRange] = useState<RangeParams>({ preset: 'last30' });
  const [hostAccountId, setHostAccountId] = useState('');
  const isOrgWide = org?.role === 'OWNER' || org?.role === 'ADMIN' || org?.role === 'AUDITOR';
  const host = isOrgWide && hostAccountId !== '' ? hostAccountId : undefined;
  const practitioner = usePractitionerAnalytics(org?.orgId ?? null, range, host);

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('analytics.practitioner.title')}</h1>
      <p>{t('analytics.practitioner.intro')}</p>
      <RangeFilter value={range} onChange={setRange} />
      {isOrgWide ? (
        <div>
          <label htmlFor="host-select">{t('analytics.practitioner.hostLabel')}</label>
          <input
            id="host-select"
            type="text"
            value={hostAccountId}
            onChange={(e) => setHostAccountId(e.target.value)}
          />
        </div>
      ) : null}
      <ExportButton
        orgId={org.orgId}
        reportKind="PRACTITIONER"
        range={range}
        {...(host !== undefined ? { hostAccountId: host } : {})}
      />
      {practitioner.isError ? <ApiErrorAlert error={practitioner.error} /> : null}
      {practitioner.isPending ? <p>{t('common.loading')}</p> : null}
      {practitioner.data !== undefined ? <AnalyticsReportView report={practitioner.data} /> : null}
    </main>
  );
}
