export interface InvoiceNumberParts {
  readonly prefix: string;
  readonly fy: string;
  readonly seq: number;
}

/**
 * Render a human-readable invoice/credit-note number from a template (038, FR-009). The default template
 * is `{PREFIX}/{FY}/{NNNNNN}` → e.g. `INV/2026-27/000123`; `{NNNNNN}` is the sequence zero-padded to 6.
 * Substitution is positional on the named tokens so a per-org override (different separators/width) still
 * renders deterministically.
 */
export const formatInvoiceNumber = (template: string, parts: InvoiceNumberParts): string =>
  template
    .replace('{PREFIX}', parts.prefix)
    .replace('{FY}', parts.fy)
    .replace(/\{N+\}/, (m) => String(parts.seq).padStart(m.length - 2, '0'));
