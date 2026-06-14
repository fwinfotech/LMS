import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AnalyticsReportView } from '../../components/analytics/analytics-report-view';
import { RangeFilter } from '../../components/analytics/range-filter';
import { ExportButton } from '../../components/analytics/export-button';
import { useComplianceSummaryAnalytics, type RangeParams } from '../../hooks/use-analytics';

/**
 * Compliance-summary report page (FR-009). A read-only roll-up over a range; distinct from
 * feature 014's current-posture /compliance checklist. Reuses ChartWithTable.
 */
export function AnalyticsComplianceSummaryPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [range, setRange] = useState<RangeParams>({ preset: 'last30' });
  const report = useComplianceSummaryAnalytics(org?.orgId ?? null, range);

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('analytics.compliance.title')}</h1>
      <p>{t('analytics.compliance.intro')}</p>
      <RangeFilter value={range} onChange={setRange} />
      <ExportButton orgId={org.orgId} reportKind="COMPLIANCE" range={range} />
      {report.isError ? <ApiErrorAlert error={report.error} /> : null}
      {report.isPending ? <p>{t('common.loading')}</p> : null}
      {report.data !== undefined ? <AnalyticsReportView report={report.data} /> : null}
    </main>
  );
}
