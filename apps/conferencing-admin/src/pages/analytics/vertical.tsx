import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { AnalyticsReportView } from '../../components/analytics/analytics-report-view';
import { ExportButton } from '../../components/analytics/export-button';
import { RangeFilter } from '../../components/analytics/range-filter';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { type RangeParams, useVerticalAnalytics } from '../../hooks/use-analytics';

type Vertical = 'LEGAL' | 'THERAPY' | 'EDUCATION' | 'FITNESS';
const VERTICALS: Vertical[] = ['THERAPY', 'LEGAL', 'EDUCATION', 'FITNESS'];

/**
 * Vertical report-set dashboard (US5). The active vertical drives the report set; a vertical
 * override selector previews another set over the SAME facts (switching changes the set, not the
 * data). Reuses ChartWithTable.
 */
export function AnalyticsVerticalPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const [range, setRange] = useState<RangeParams>({ preset: 'last30' });
  const [vertical, setVertical] = useState<Vertical | ''>('');
  const selected = vertical === '' ? undefined : vertical;
  const report = useVerticalAnalytics(org?.orgId ?? null, range, selected);

  if (org === null) return <SignInGate />;

  return (
    <main>
      <AdminNav />
      <h1>{t('analytics.vertical.title')}</h1>
      <p>{t('analytics.vertical.intro')}</p>
      <RangeFilter value={range} onChange={setRange} />
      <div>
        <label htmlFor="vertical-select">{t('analytics.vertical.selectLabel')}</label>
        <select
          id="vertical-select"
          value={vertical}
          onChange={(e) => setVertical(e.target.value as Vertical | '')}
        >
          <option value="">—</option>
          {VERTICALS.map((v) => (
            <option key={v} value={v}>
              {t(`analytics.vertical.${v.toLowerCase()}`)}
            </option>
          ))}
        </select>
      </div>
      <ExportButton
        orgId={org.orgId}
        reportKind="VERTICAL"
        range={range}
        {...(selected !== undefined ? { vertical: selected } : {})}
      />
      {report.isError ? <ApiErrorAlert error={report.error} /> : null}
      {report.isPending ? <p>{t('common.loading')}</p> : null}
      {report.data !== undefined ? <AnalyticsReportView report={report.data} /> : null}
    </main>
  );
}
