import { describe, expect, it } from 'vitest';

import { parseCsv } from './csv';
import { buildCsvExport, buildExport, buildPdfExport, type ReportSection } from './export';

const META = { title: 'Delivery Report', filterScope: 'none', generatedAt: Date.UTC(2026, 5, 21) };

const forecastSection: ReportSection = {
  title: 'Forecast',
  headers: ['metric', 'value'],
  rows: [
    ['p50', '6'],
    ['p85', '9'],
  ],
};

const boardSection: ReportSection = {
  title: 'Board',
  headers: ['id', 'title'],
  rows: [['n1', 'Task, with comma']],
};

describe('export builder (049 T036)', () => {
  it('builds a single-widget CSV whose values re-parse to the source rows', () => {
    const artifact = buildCsvExport([forecastSection], META);
    expect(artifact.format).toBe('csv');
    expect(artifact.filename).toBe('delivery-report.csv');
    expect(artifact.rowCount).toBe(2);
    const parsed = parseCsv(artifact.content);
    // Single section: header + rows (no section-title line when only one section).
    expect(parsed[0]).toEqual(['metric', 'value']);
    expect(parsed).toContainEqual(['p50', '6']);
  });

  it('builds a whole-dashboard CSV with one labeled section per widget', () => {
    const artifact = buildCsvExport([forecastSection, boardSection], META);
    const parsed = parseCsv(artifact.content);
    expect(parsed).toContainEqual(['Forecast']);
    expect(parsed).toContainEqual(['Board']);
    // The comma value survived escaping → re-parses intact.
    expect(parsed).toContainEqual(['n1', 'Task, with comma']);
  });

  it('emits a header-only section for an empty analytic', () => {
    const empty: ReportSection = { title: 'Cycle time', headers: ['metric', 'value'], rows: [] };
    const artifact = buildCsvExport([empty], META);
    expect(artifact.rowCount).toBe(0);
    expect(parseCsv(artifact.content)[0]).toEqual(['metric', 'value']);
  });

  it('buildExport dispatches on format', () => {
    expect(buildExport('csv', [forecastSection], META).format).toBe('csv');
    expect(buildExport('pdf', [forecastSection], META).format).toBe('pdf');
  });

  it('a PDF artifact carries the title, content, filter scope, and timestamp', () => {
    const pdf = buildPdfExport([forecastSection], META);
    expect(pdf.content).toContain('Delivery Report');
    expect(pdf.content).toContain('Forecast');
    expect(pdf.content).toContain('Filter: none');
    expect(pdf.content).toContain('2026-06-21');
  });
});
