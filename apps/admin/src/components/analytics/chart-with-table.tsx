import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyticsReportDto } from '../../hooks/use-analytics';

/**
 * ChartWithTable (feature 018, R9/FR-024). A recharts bar chart (aria-hidden DECORATION) paired
 * with an ALWAYS-PRESENT accessible data <table> rendering the identical numbers — the table is
 * the source of truth (WCAG 2.2 AA; status never color-only; numbers localized via Intl). A
 * suppressed point shows the "not enough data" indicator, never a number.
 */

export type AnalyticsSeries = AnalyticsReportDto['series'][number];

function localeNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

export function ChartWithTable({ series }: { series: AnalyticsSeries }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const metricLabel = t(`analytics.metric.${metricLabelKey(series.metricKey)}`, {
    defaultValue: series.metricKey,
  });
  const caption =
    series.dimension === '_all'
      ? metricLabel
      : `${metricLabel} — ${series.dimension}`;

  const chartData = series.points.map((p) => ({
    date: p.date,
    value: p.suppressed === true ? null : (p.value ?? null),
  }));

  return (
    <figure aria-label={caption} data-testid={`chart-${series.metricKey}-${series.dimension}`}>
      <figcaption>{caption}</figcaption>
      {/* The chart is decorative; the table below carries the semantics. */}
      <div aria-hidden="true" style={{ width: '100%', height: 160 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" />
            <YAxis />
            <Tooltip />
            <Bar dataKey="value" fill="#1f5fbf" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table data-testid={`table-${series.metricKey}-${series.dimension}`}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t('analytics.table.date')}</th>
            <th scope="col">{t('analytics.table.value')}</th>
          </tr>
        </thead>
        <tbody>
          {series.points.length === 0 ? (
            <tr>
              <td colSpan={2}>{t('analytics.table.empty')}</td>
            </tr>
          ) : (
            series.points.map((point) => (
              <tr key={`${series.metricKey}-${series.dimension}-${point.date}`}>
                <td>{point.date}</td>
                <td>
                  {point.suppressed === true ? (
                    <span data-testid="suppressed">{t('analytics.suppressed')}</span>
                  ) : point.value !== undefined ? (
                    localeNumber(point.value, locale)
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </figure>
  );
}

/** Map a dotted metricKey to its i18n leaf key (e.g. meeting.held → meetingHeld). */
function metricLabelKey(metricKey: string): string {
  return metricKey
    .split('.')
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}
