import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { AnalyticsReportView } from '../../components/analytics/analytics-report-view';
import { ExportButton } from '../../components/analytics/export-button';
import { RangeFilter } from '../../components/analytics/range-filter';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { type RangeParams, useUsageAnalytics } from '../../hooks/use-analytics';

/**
 * Org-wide usage dashboard (US1). Core metrics via ChartWithTable + a date-range filter + an
 * asOf badge + an audited export. Org-wide; HOST is server-denied (it uses the practitioner page).
 */
export function AnalyticsUsagePage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [range, setRange] = useState<RangeParams>({ preset: 'last30' });
  const usage = useUsageAnalytics(org?.orgId ?? null, range);

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('analytics.usage.title')}</h1>
      <p>{t('analytics.usage.intro')}</p>
      <RangeFilter value={range} onChange={setRange} />
      <ExportButton orgId={org.orgId} reportKind="USAGE" range={range} />
      {usage.isError ? <ApiErrorAlert error={usage.error} /> : null}
      {usage.isPending ? <p>{t('common.loading')}</p> : null}
      {usage.data !== undefined ? <AnalyticsReportView report={usage.data} /> : null}
    </main>
  );
}
