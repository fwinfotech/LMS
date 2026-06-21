import type { AttendanceRecordItemDto } from './dto/attendance-report.dto.js';

/**
 * T038 — a dependency-free, deterministic server-rendered PDF writer (FR-020, plan R6;
 * the repo's hand-rolled-SHA-256 precedent — NO new runtime dependency). Emits a minimal
 * but valid PDF 1.4 document: a header (org name, scope/date-range, generated-at), a table
 * of the attendance columns, multi-page on overflow, and an empty-state line for an empty
 * range. Uses the standard Helvetica Type1 font (no embedding) and absolute text
 * positioning. Returns raw bytes (Uint8Array) for the `application/pdf` response.
 *
 * Determinism: pass a fixed `generatedAt` for a reproducible artifact (the export service
 * supplies the request time; tests pass a fixed instant).
 */

export interface AttendancePdfInput {
  organizationName: string;
  scopeLabel: string; // e.g. "Session …" or "2026-06-01 → 2026-06-30"
  generatedAt: Date;
  items: readonly AttendanceRecordItemDto[];
}

const PAGE_WIDTH = 612; // US Letter, points
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const LINE_HEIGHT = 14;
const ROWS_PER_PAGE = 40;

/** Escape a string for a PDF literal string `( ... )`. */
function pdfEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\r\n]+/g, ' ');
}

/** ASCII-fold (the standard Helvetica encoding is Latin-1; keep it printable ASCII). */
function ascii(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '?');
}

interface TextOp {
  x: number;
  y: number;
  size: number;
  text: string;
}

function rowLine(item: AttendanceRecordItemDto): string {
  const id = item.subject.accountId ?? item.subject.guestId ?? '';
  const date = item.firstJoinAt !== null ? item.firstJoinAt.slice(0, 10) : '';
  return [
    item.subject.displayName,
    item.subject.type,
    `${item.creditedMinutes}m`,
    `bo:${item.breakoutMinutes}m`,
    item.effectiveVerdict,
    item.lateJoin ? 'late' : '-',
    item.earlyLeave ? 'early' : '-',
    item.participationScore !== null ? `score:${item.participationScore}` : '-',
    item.certificate?.status ?? '-',
    date,
    id,
  ].join('  ');
}

/** Build the text operations for every page (header repeated; rows paginated). */
function buildPages(input: AttendancePdfInput): TextOp[][] {
  const pages: TextOp[][] = [];
  const items = input.items;
  const totalPages = Math.max(1, Math.ceil(items.length / ROWS_PER_PAGE));

  for (let p = 0; p < totalPages; p += 1) {
    const ops: TextOp[] = [];
    let y = PAGE_HEIGHT - MARGIN;
    ops.push({
      x: MARGIN,
      y,
      size: 16,
      text: ascii(`${input.organizationName} — Attendance report`),
    });
    y -= LINE_HEIGHT + 6;
    ops.push({ x: MARGIN, y, size: 10, text: ascii(`Scope: ${input.scopeLabel}`) });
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
    ops.push({
      x: MARGIN,
      y,
      size: 9,
      text: 'Participant  Kind  Credited  Breakout  Verdict  Late  Early  Participation  Certificate  Date  Id',
    });
    y -= LINE_HEIGHT;

    const slice = items.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
    if (slice.length === 0) {
      ops.push({ x: MARGIN, y, size: 10, text: 'No attendance in range.' });
    } else {
      for (const item of slice) {
        ops.push({ x: MARGIN, y, size: 9, text: ascii(rowLine(item)) });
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

/** Assemble the PDF bytes from the page text-operation lists. */
export function renderAttendancePdf(input: AttendancePdfInput): Uint8Array {
  const pages = buildPages(input);

  // Object layout: 1=Catalog, 2=Pages, 3=Font, then per page: Page obj + Content obj.
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  const contentObjNums: number[] = [];

  let nextObj = 4;
  for (let i = 0; i < pages.length; i += 1) {
    pageObjNums.push(nextObj++);
    contentObjNums.push(nextObj++);
  }

  // 1: Catalog
  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  // 2: Pages
  const kids = pageObjNums.map((n) => `${n} 0 R`).join(' ');
  objects[2] = `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`;
  // 3: Font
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

  // Serialize with a cross-reference table.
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
