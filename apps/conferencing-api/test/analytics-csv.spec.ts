import { describe, expect, it } from 'vitest';

import {
  ANALYTICS_CSV_HEADER,
  analyticsReportToCsv,
  SUPPRESSED_SENTINEL,
} from '../src/analytics/analytics-csv.js';
import type { AnalyticsReportDto } from '../src/analytics/dto/analytics-report.dto.js';

/**
 * T038 — pure CSV serializer spec (US4/US6). Header is always present (empty → header-only); a
 * suppressed cell renders the sentinel, NEVER the value (SC-007).
 */
function report(series: AnalyticsReportDto['series']): AnalyticsReportDto {
  return {
    asOf: '2026-06-14T00:00:00.000Z',
    freshnessWindowSeconds: 900,
    timezone: 'Asia/Kolkata',
    range: { from: '2026-06-01', to: '2026-06-14' },
    scope: 'org',
    series,
    totals: [],
  };
}

describe('analyticsReportToCsv', () => {
  it('emits a header-only artifact for an empty report (valid empty export)', () => {
    const result = analyticsReportToCsv(report([]));
    expect(result.csv).toBe(ANALYTICS_CSV_HEADER.join(','));
    expect(result.rowCount).toBe(0);
    expect(result.suppressedCellCount).toBe(0);
  });

  it('serializes metric rows (metrics-as-rows)', () => {
    const result = analyticsReportToCsv(
      report([
        {
          metricKey: 'meeting.held',
          dimension: '_all',
          points: [{ date: '2026-06-13', value: 12 }],
        },
      ]),
    );
    expect(result.rowCount).toBe(1);
    expect(result.csv).toContain('meeting.held,_all,2026-06-13,12,');
  });

  it('renders a suppressed cell as the sentinel — never the value', () => {
    const result = analyticsReportToCsv(
      report([
        {
          metricKey: 'noShow.rate',
          dimension: '_all',
          points: [{ date: '2026-06-13', suppressed: true }],
        },
      ]),
    );
    expect(result.suppressedCellCount).toBe(1);
    expect(result.csv).toContain(SUPPRESSED_SENTINEL);
    // No numeric value is present for the suppressed row.
    const dataLine = result.csv.split('\r\n')[1] ?? '';
    expect(dataLine).toBe(`noShow.rate,_all,2026-06-13,${SUPPRESSED_SENTINEL},`);
  });
});
