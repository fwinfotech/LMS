import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { AnalyticsReportView } from '../../components/analytics/analytics-report-view';
import { ExportButton } from '../../components/analytics/export-button';
import { RangeFilter } from '../../components/analytics/range-filter';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { type RangeParams, useRevenueAnalytics } from '../../hooks/use-analytics';

/**
 * Revenue dashboard (US3). Billing-gated: the UI hides the surface for a non-billing role (a UI
 * hint only — the server is authoritative). Aggregates only.
 */
export function AnalyticsRevenuePage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [range, setRange] = useState<RangeParams>({ preset: 'last30' });
  const canSeeRevenue = org !== null && roleHasPermission(org.role, 'billing:read');
  const revenue = useRevenueAnalytics(org?.orgId ?? null, range, { enabled: canSeeRevenue });

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('analytics.revenue.title')}</h1>
      <p>{t('analytics.revenue.intro')}</p>
      {!canSeeRevenue ? (
        <p role="alert" data-testid="revenue-restricted">
          {t('analytics.revenue.restricted')}
        </p>
      ) : (
        <>
          <RangeFilter value={range} onChange={setRange} />
          <ExportButton orgId={org.orgId} reportKind="REVENUE" range={range} />
          {revenue.isError ? <ApiErrorAlert error={revenue.error} /> : null}
          {revenue.isPending ? <p>{t('common.loading')}</p> : null}
          {revenue.data !== undefined ? <AnalyticsReportView report={revenue.data} /> : null}
        </>
      )}
    </main>
  );
}
