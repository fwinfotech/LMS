/**
 * Minimal, dependency-free CSV serializer for report exports (027). RFC-4180 quoting: a field is
 * wrapped in double quotes when it contains a comma, quote, or newline, and embedded quotes are
 * doubled. Pure — no I/O — so the export job and the controller share one tested implementation.
 */
const escapeField = (value: unknown): string => {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Serialize uniform rows to CSV, emitting `columns` as the header in order. */
export const toCsv = <T>(columns: readonly (keyof T)[], rows: readonly T[]): string => {
  const header = columns.map((c) => escapeField(c as string)).join(',');
  const body = rows.map((row) => columns.map((c) => escapeField(row[c])).join(','));
  return [header, ...body].join('\n');
};
