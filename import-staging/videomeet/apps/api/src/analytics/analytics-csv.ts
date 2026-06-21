import type { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T039 — pure CSV serializer for an analytics report (feature 018, R6, the attendance-csv
 * precedent). Metrics-as-rows; the header is ALWAYS present (an empty range → a valid header-
 * only artifact, SC-007). A suppressed cell renders the SUPPRESSED sentinel, NEVER the value
 * (FR-012/SC-007). Facts only — no content.
 */

export const ANALYTICS_CSV_HEADER = [
  'metric_key',
  'dimension',
  'date',
  'value',
  'cohort_size',
] as const;

/** The suppressed-cell sentinel rendered in CSV/PDF (never a number). */
export const SUPPRESSED_SENTINEL = 'SUPPRESSED';

function csvField(value: string | number | null): string {
  if (value === null) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** A flat CSV row + whether the cell is suppressed (for the suppressedCellCount tally). */
export interface AnalyticsCsvResult {
  csv: string;
  rowCount: number;
  suppressedCellCount: number;
}

/** Serialize a report's per-day series points to CSV (one row per metric/dimension/day point). */
export function analyticsReportToCsv(report: AnalyticsReportDto): AnalyticsCsvResult {
  const lines: string[] = [];
  let rowCount = 0;
  let suppressedCellCount = 0;

  for (const series of report.series) {
    for (const point of series.points) {
      rowCount += 1;
      let valueCell: string;
      if (point.suppressed === true) {
        valueCell = SUPPRESSED_SENTINEL;
        suppressedCellCount += 1;
      } else {
        valueCell = point.value !== undefined ? String(point.value) : '';
      }
      lines.push(
        [
          series.metricKey,
          series.dimension,
          point.date,
          valueCell,
          point.cohortSize !== undefined ? String(point.cohortSize) : '',
        ]
          .map(csvField)
          .join(','),
      );
    }
  }

  const csv = [ANALYTICS_CSV_HEADER.join(','), ...lines].join('\r\n');
  return { csv, rowCount, suppressedCellCount };
}
