/**
 * The PdfRenderer PORT + a deterministic table/section adapter (049 T043, FR-016, Constitution VII/X —
 * "ports before runtimes"). v1 ships NO headless browser: the default adapter renders a deterministic,
 * plain-text table/section document (dashboard title, each widget title + tabular content, the active
 * filter scope, and a generation timestamp). A heavier visual runtime can be swapped behind this port
 * later without touching the export builder or routes. Pure + framework-agnostic.
 */

/** One tabular section of a report (one widget, or one logical part of a dashboard). */
export interface ReportSection {
  title: string;
  headers: string[];
  rows: string[][];
}

/** The whole report a renderer turns into an artifact. */
export interface ReportDocument {
  title: string;
  /** Human-readable description of the active filter/selection scope (FR-016). */
  filterScope: string;
  /** Generation timestamp in epoch-ms (injected for deterministic tests). */
  generatedAt: number;
  sections: ReportSection[];
}

/** A rendered artifact's bytes (text) plus how many elements it covered (for the cap, FR-017). */
export interface RenderedArtifact {
  content: string;
  elementCount: number;
}

/** The swappable PDF rendering port. */
export interface PdfRenderer {
  render(doc: ReportDocument): RenderedArtifact;
}

/** Format an epoch-ms timestamp deterministically (UTC ISO) for the report header. */
function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * The default deterministic adapter. Emits a stable text document: a header (title, filter scope,
 * generated-at), then each section's title + a fixed-width-ish table (header row, separator, data
 * rows). Deterministic given its input — the same document always renders byte-identically (so the
 * unit test can assert exact content). `elementCount` is the total number of rendered data rows across
 * all sections, which the export builder bounds against the page/element cap.
 */
export class TableSectionPdfRenderer implements PdfRenderer {
  render(doc: ReportDocument): RenderedArtifact {
    const lines: string[] = [];
    lines.push(`# ${doc.title}`);
    lines.push(`Filter: ${doc.filterScope}`);
    lines.push(`Generated: ${formatTimestamp(doc.generatedAt)}`);
    lines.push('');

    let elementCount = 0;
    for (const section of doc.sections) {
      lines.push(`## ${section.title}`);
      if (section.headers.length > 0) lines.push(section.headers.join(' | '));
      lines.push(section.headers.map(() => '---').join(' | '));
      for (const row of section.rows) {
        lines.push(row.join(' | '));
        elementCount += 1;
      }
      lines.push('');
    }
    return { content: lines.join('\n'), elementCount };
  }
}
