import { SUPPRESSED_SENTINEL } from './analytics-csv.js';
import type { AnalyticsReportDto } from './dto/analytics-report.dto.js';

/**
 * T040 — a dependency-free, deterministic server-rendered PDF for an analytics report (feature
 * 018, R6; reuses the attendance-pdf approach — NO new runtime dependency). A header (org name,
 * report kind, scope/range, generated-at) + a table of metric rows, multi-page on overflow, and
 * an empty-state line for an empty range. A suppressed cell renders the SUPPRESSED sentinel,
 * never the value (FR-012/SC-007). Returns raw PDF 1.4 bytes for the `application/pdf` response.
 */

export interface AnalyticsPdfInput {
  organizationName: string;
  reportKind: string;
  scopeLabel: string;
  generatedAt: Date;
  report: AnalyticsReportDto;
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const LINE_HEIGHT = 14;
const ROWS_PER_PAGE = 40;

function pdfEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\r\n]+/g, ' ');
}

function ascii(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '?');
}

interface TextOp {
  x: number;
  y: number;
  size: number;
  text: string;
}

interface MetricRow {
  metricKey: string;
  dimension: string;
  date: string;
  value: string;
}

/** Flatten the report series into printable rows. */
function rowsOf(report: AnalyticsReportDto): MetricRow[] {
  const rows: MetricRow[] = [];
  for (const series of report.series) {
    for (const point of series.points) {
      const value =
        point.suppressed === true
          ? SUPPRESSED_SENTINEL
          : point.value !== undefined
            ? String(point.value)
            : '';
      rows.push({
        metricKey: series.metricKey,
        dimension: series.dimension,
        date: point.date,
        value,
      });
    }
  }
  return rows;
}

function buildPages(input: AnalyticsPdfInput): TextOp[][] {
  const rows = rowsOf(input.report);
  const pages: TextOp[][] = [];
  const totalPages = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE));

  for (let p = 0; p < totalPages; p += 1) {
    const ops: TextOp[] = [];
    let y = PAGE_HEIGHT - MARGIN;
    ops.push({
      x: MARGIN,
      y,
      size: 16,
      text: ascii(`${input.organizationName} — Analytics (${input.reportKind})`),
    });
    y -= LINE_HEIGHT + 6;
    ops.push({ x: MARGIN, y, size: 10, text: ascii(`Scope: ${input.scopeLabel}`) });
    y -= LINE_HEIGHT;
    ops.push({
      x: MARGIN,
      y,
      size: 10,
      text: ascii(`Range: ${input.report.range.from} -> ${input.report.range.to}`),
    });
    y -= LINE_HEIGHT;
    ops.push({ x: MARGIN, y, size: 10, text: ascii(`As of: ${input.report.asOf ?? 'n/a'}`) });
    y -= LINE_HEIGHT;
    ops.push({
      x: MARGIN,
      y,
      size: 10,
      text: ascii(`Generated: ${input.generatedAt.toISOString()}`),
    });
    y -= LINE_HEIGHT;
    ops.push({ x: MARGIN, y, size: 10, text: `Page ${p + 1} of ${totalPages}` });
    y -= LINE_HEIGHT + 8;
    ops.push({ x: MARGIN, y, size: 9, text: 'Metric  Dimension  Date  Value' });
    y -= LINE_HEIGHT;

    const slice = rows.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
    if (slice.length === 0) {
      ops.push({ x: MARGIN, y, size: 10, text: 'No data for this range.' });
    } else {
      for (const row of slice) {
        ops.push({
          x: MARGIN,
          y,
          size: 9,
          text: ascii(`${row.metricKey}  ${row.dimension}  ${row.date}  ${row.value}`),
        });
        y -= LINE_HEIGHT;
      }
    }
    pages.push(ops);
  }
  return pages;
}

function contentStream(ops: readonly TextOp[]): string {
  const parts: string[] = ['BT', '/F1 10 Tf'];
  for (const op of ops) {
    parts.push(`/F1 ${op.size} Tf`);
    parts.push(`1 0 0 1 ${op.x} ${op.y} Tm`);
    parts.push(`(${pdfEscape(op.text)}) Tj`);
  }
  parts.push('ET');
  return parts.join('\n');
}

/** Assemble the PDF bytes (reuses the attendance-pdf object/xref layout). */
export function renderAnalyticsPdf(input: AnalyticsPdfInput): Uint8Array {
  const pages = buildPages(input);

  const objects: string[] = [];
  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];

  let nextObj = 4;
  for (let i = 0; i < pages.length; i += 1) {
    pageObjNums.push(nextObj++);
    contentObjNums.push(nextObj++);
  }

  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  const kids = pageObjNums.map((n) => `${n} 0 R`).join(' ');
  objects[2] = `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`;
  objects[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`;

  for (let i = 0; i < pages.length; i += 1) {
    const pageNum = pageObjNums[i] as number;
    const contentNum = contentObjNums[i] as number;
    objects[pageNum] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>`;
    const stream = contentStream(pages[i] as TextOp[]);
    objects[contentNum] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }

  const encoder = new TextEncoder();
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  const totalObjects = nextObj - 1;
  for (let i = 1; i <= totalObjects; i += 1) {
    offsets[i] = encoder.encode(body).length;
    body += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = encoder.encode(body).length;
  body += `xref\n0 ${totalObjects + 1}\n`;
  body += `0000000000 65535 f \n`;
  for (let i = 1; i <= totalObjects; i += 1) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xrefOffset}\n%%EOF`;

  return encoder.encode(body);
}
