import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../lib/app-config';
import type {
  AnalyticsReportDto,
  AnalyticsSeriesDto,
} from '../hooks/use-analytics';

/**
 * Feature 018 — the accessible analytics report view for mobile. Native chart libs
 * add native dependencies, so on mobile the ACCESSIBLE DATA TABLE is the source of
 * truth (the batch brief: prefer the data-table; a chart, if shown, must have a
 * table alternative). Renders the asOf freshness badge + one labelled table per
 * series + a totals table. A suppressed point shows the "not enough data" indicator
 * as TEXT, never a number (small-cohort suppression). Numbers localized via Intl.
 */
function localeNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === 'hi' ? 'hi-IN' : locale).format(value);
}

function SeriesTable({ series }: { series: AnalyticsSeriesDto }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const caption =
    series.dimension === '_all'
      ? series.metricKey
      : `${series.metricKey} — ${series.dimension}`;

  return (
    <View
      style={styles.section}
      accessibilityLabel={caption}
      testID={`analytics-series-${series.metricKey}-${series.dimension}`}
    >
      <Text style={styles.caption} accessibilityRole="header">
        {caption}
      </Text>
      <View style={styles.headerRow}>
        <Text style={[styles.cell, styles.headerCell]}>
          {t('analytics.table.date')}
        </Text>
        <Text style={[styles.cell, styles.headerCell]}>
          {t('analytics.table.value')}
        </Text>
      </View>
      {series.points.length === 0 ? (
        <Text style={styles.empty} accessibilityRole="text">
          {t('analytics.table.empty')}
        </Text>
      ) : (
        series.points.map((point) => (
          <View key={point.date} style={styles.row}>
            <Text style={styles.cell}>{point.date}</Text>
            <Text style={styles.cell}>
              {point.suppressed === true ? (
                <Text testID="analytics-suppressed">
                  {t('analytics.suppressed')}
                </Text>
              ) : point.value !== undefined ? (
                localeNumber(point.value, locale)
              ) : (
                '—'
              )}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

export function AnalyticsReportView({
  report,
}: {
  report: AnalyticsReportDto;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  return (
    <View style={styles.container}>
      <Text
        style={styles.asOf}
        accessibilityRole="text"
        testID="analytics-asof"
      >
        {report.asOf !== null
          ? t('analytics.asOf', {
              time: formatDateTime(report.asOf, locale),
            })
          : t('analytics.asOfNone')}
      </Text>

      {report.series.length === 0 ? (
        <Text
          style={styles.empty}
          accessibilityRole="text"
          testID="analytics-empty"
        >
          {t('analytics.emptyRange')}
        </Text>
      ) : (
        report.series.map((series) => (
          <SeriesTable
            key={`${series.metricKey}-${series.dimension}`}
            series={series}
          />
        ))
      )}

      <View style={styles.section}>
        <Text style={styles.caption} accessibilityRole="header">
          {t('analytics.totals')}
        </Text>
        <View style={styles.headerRow}>
          <Text style={[styles.cell, styles.headerCell]}>
            {t('analytics.table.metric')}
          </Text>
          <Text style={[styles.cell, styles.headerCell]}>
            {t('analytics.table.value')}
          </Text>
        </View>
        {report.totals.map((total) => (
          <View
            key={total.metricKey}
            style={styles.row}
            testID={`analytics-total-${total.metricKey}`}
          >
            <Text style={styles.cell}>{total.metricKey}</Text>
            <Text style={styles.cell}>
              {total.suppressed === true ? (
                <Text testID="analytics-suppressed">
                  {t('analytics.suppressed')}
                </Text>
              ) : total.value !== undefined ? (
                localeNumber(total.value, locale)
              ) : (
                '—'
              )}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 8 },
  asOf: { fontSize: 13, color: '#444' },
  section: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
    gap: 2,
  },
  caption: { fontSize: 15, fontWeight: '600', marginBottom: 4 },
  headerRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderColor: '#ccc',
    paddingBottom: 4,
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderColor: '#f0f0f0',
  },
  cell: { flex: 1, fontSize: 14 },
  headerCell: { fontWeight: '600', color: '#444' },
  empty: { fontSize: 14, color: '#444', marginTop: 6 },
});
