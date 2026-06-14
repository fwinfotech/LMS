import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../../lib/app-config';
import type { AnalyticsReportDto } from '../../hooks/use-analytics';
import { ChartWithTable } from './chart-with-table';

/**
 * Renders a report envelope: the asOf freshness badge + a ChartWithTable per series + a totals
 * table. Empty range → an explicit empty-state message (FR-006). The asOf badge never claims data
 * fresher than it is (it shows the last refresh time or "no data yet").
 */
export function AnalyticsReportView({ report }: { report: AnalyticsReportDto }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  return (
    <div>
      <p data-testid="analytics-asof">
        {report.asOf !== null
          ? t('analytics.asOf', { time: formatDateTime(report.asOf, locale) })
          : t('analytics.asOfNone')}
      </p>

      {report.series.length === 0 ? (
        <p data-testid="analytics-empty">{t('analytics.emptyRange')}</p>
      ) : (
        report.series.map((series) => (
          <ChartWithTable
            key={`${series.metricKey}-${series.dimension}`}
            series={series}
          />
        ))
      )}

      <table data-testid="analytics-totals">
        <caption>{t('analytics.totals')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('analytics.table.metric')}</th>
            <th scope="col">{t('analytics.table.value')}</th>
          </tr>
        </thead>
        <tbody>
          {report.totals.map((total) => (
            <tr key={total.metricKey} data-testid={`total-${total.metricKey}`}>
              <td>
                {t(`analytics.metric.${metricLabelKey(total.metricKey)}`, {
                  defaultValue: total.metricKey,
                })}
              </td>
              <td>
                {total.suppressed === true ? (
                  <span data-testid="suppressed">{t('analytics.suppressed')}</span>
                ) : total.value !== undefined ? (
                  new Intl.NumberFormat(locale).format(total.value)
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function metricLabelKey(metricKey: string): string {
  return metricKey
    .split('.')
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}
