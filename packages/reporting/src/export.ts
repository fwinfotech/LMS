/**
 * The export builder (049 T038/T044, FR-012/013/015/016/017). Turns a set of report sections (one per
 * widget, or one per dashboard widget) at the current selection/filter scope into a CSV or PDF
 * artifact, enforcing a configurable size cap with a typed cap error — NEVER a hang or a 500
 * (SC-008). Explicitly separate from GDPR/DSAR export (FR-015): this is operational reporting only.
 *
 * The caller supplies already-computed sections (the route composes forecast / cycle-time / CPM / board
 * datasets through the analytics + scheduling ports); this module owns serialization + the cap, so the
 * round-trip + cap invariants are proven against pure inputs.
 */
import { QuotaExceededError } from '@repo/novaflow-shared-kernel';

import { serializeCsv } from './csv';
import {
  type PdfRenderer,
  type ReportDocument,
  type ReportSection,
  TableSectionPdfRenderer,
} from './pdf-port';

export type { ReportSection };

/** Default caps (FR-017). Rows for CSV; rendered elements (data rows) for PDF. */
export const DEFAULT_CSV_ROW_CAP = 50_000;
export const DEFAULT_PDF_ELEMENT_CAP = 10_000;

export interface ExportMeta {
  /** The dashboard/widget title used as the report title + filename stem. */
  title: string;
  /** Human-readable active filter/selection scope (FR-016); 'none' when unfiltered. */
  filterScope: string;
  /** Generation timestamp (epoch-ms), injected for deterministic output. */
  generatedAt: number;
}

export interface ExportArtifact {
  format: 'csv' | 'pdf';
  filename: string;
  content: string;
  rowCount: number;
}

/** Sanitize a title into a safe filename stem. */
function fileStem(title: string): string {
  const stem = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stem.length > 0 ? stem : 'export';
}

/** Total data rows across all sections (excludes header rows). The cap unit for CSV + PDF. */
function totalRows(sections: readonly ReportSection[]): number {
  return sections.reduce((sum, s) => sum + s.rows.length, 0);
}

/**
 * Build a CSV artifact: one logical block per section (a section-title line, a header row, the data
 * rows, then a blank line between sections), all RFC-4180 escaped. Empty analytics yield a
 * header-only section (FR — empty analytic → header-only CSV). Over the row cap → a typed
 * QUOTA_EXCEEDED error (FR-017, never a hang/500).
 */
export function buildCsvExport(
  sections: readonly ReportSection[],
  meta: ExportMeta,
  opts: { rowCap?: number } = {},
): ExportArtifact {
  const rowCap = opts.rowCap ?? DEFAULT_CSV_ROW_CAP;
  const rows = totalRows(sections);
  if (rows > rowCap) {
    throw new QuotaExceededError('Export exceeds the maximum row count; narrow the filter and retry', {
      reason: 'EXPORT_TOO_LARGE',
      rowCount: rows,
      cap: rowCap,
    });
  }

  const matrix: string[][] = [];
  sections.forEach((section, idx) => {
    if (idx > 0) matrix.push([]); // blank separator line between sections
    if (sections.length > 1) matrix.push([section.title]);
    matrix.push(section.headers);
    for (const r of section.rows) matrix.push(r);
  });

  return {
    format: 'csv',
    filename: `${fileStem(meta.title)}.csv`,
    content: serializeCsv(matrix),
    rowCount: rows,
  };
}

/**
 * Build a PDF artifact via the PdfRenderer port (FR-016): the report title, every section's title +
 * tabular content, the active filter scope, and the generation timestamp. Over the element cap → a
 * typed QUOTA_EXCEEDED error (FR-017). The default renderer is the deterministic table/section adapter;
 * a heavier runtime can be injected without changing this code.
 */
export function buildPdfExport(
  sections: readonly ReportSection[],
  meta: ExportMeta,
  opts: { elementCap?: number; renderer?: PdfRenderer } = {},
): ExportArtifact {
  const elementCap = opts.elementCap ?? DEFAULT_PDF_ELEMENT_CAP;
  const rows = totalRows(sections);
  if (rows > elementCap) {
    throw new QuotaExceededError('Export exceeds the maximum element count; narrow the filter and retry', {
      reason: 'EXPORT_TOO_LARGE',
      elementCount: rows,
      cap: elementCap,
    });
  }

  const renderer = opts.renderer ?? new TableSectionPdfRenderer();
  const doc: ReportDocument = {
    title: meta.title,
    filterScope: meta.filterScope,
    generatedAt: meta.generatedAt,
    sections: [...sections],
  };
  const rendered = renderer.render(doc);
  return {
    format: 'pdf',
    filename: `${fileStem(meta.title)}.pdf`,
    content: rendered.content,
    rowCount: rows,
  };
}

/** Dispatch on format (FR-012/013). */
export function buildExport(
  format: 'csv' | 'pdf',
  sections: readonly ReportSection[],
  meta: ExportMeta,
  opts: { rowCap?: number; elementCap?: number; renderer?: PdfRenderer } = {},
): ExportArtifact {
  return format === 'csv'
    ? buildCsvExport(sections, meta, opts.rowCap !== undefined ? { rowCap: opts.rowCap } : {})
    : buildPdfExport(sections, meta, {
        ...(opts.elementCap !== undefined ? { elementCap: opts.elementCap } : {}),
        ...(opts.renderer ? { renderer: opts.renderer } : {}),
      });
}
