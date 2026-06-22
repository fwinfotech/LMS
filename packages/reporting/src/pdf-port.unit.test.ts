import { QuotaExceededError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { buildPdfExport, type ReportSection } from './export';
import { type ReportDocument, TableSectionPdfRenderer } from './pdf-port';

const doc: ReportDocument = {
  title: 'Q2 Dashboard',
  filterScope: '3 selected node(s)',
  generatedAt: Date.UTC(2026, 5, 21, 12, 0, 0),
  sections: [
    { title: 'Forecast', headers: ['metric', 'value'], rows: [['p50', '6']] },
    { title: 'Board', headers: ['id', 'title'], rows: [['n1', 'Ship it']] },
  ],
};

describe('PdfRenderer port — TableSectionPdfRenderer (049 T042)', () => {
  it('emits the dashboard title, every widget title + content, filter scope, and timestamp', () => {
    const out = new TableSectionPdfRenderer().render(doc);
    expect(out.content).toContain('# Q2 Dashboard');
    expect(out.content).toContain('Filter: 3 selected node(s)');
    expect(out.content).toContain('Generated: 2026-06-21T12:00:00.000Z');
    expect(out.content).toContain('## Forecast');
    expect(out.content).toContain('## Board');
    expect(out.content).toContain('p50 | 6');
    expect(out.content).toContain('n1 | Ship it');
    // elementCount = total data rows across sections.
    expect(out.elementCount).toBe(2);
  });

  it('renders deterministically (same input → identical output)', () => {
    const a = new TableSectionPdfRenderer().render(doc);
    const b = new TableSectionPdfRenderer().render(doc);
    expect(a.content).toBe(b.content);
  });

  it('oversized → typed cap error through the export builder (FR-017)', () => {
    const big: ReportSection = { title: 'big', headers: ['x'], rows: Array.from({ length: 3 }, (_, i) => [`r${i}`]) };
    expect(() => buildPdfExport([big], { title: 't', filterScope: 'none', generatedAt: 0 }, { elementCap: 2 })).toThrow(
      QuotaExceededError,
    );
  });
});
