/**
 * RFC-4180 CSV serializer + parser (049 T037, FR-014, SC-003). A value containing a comma, double
 * quote, CR, or LF is wrapped in double quotes with embedded quotes doubled. serialize→parse is
 * LOSSLESS — the round-trip returns exactly the original string values (the csv-roundtrip invariant).
 * Pure + framework-agnostic; no Node-only APIs.
 */

const DELIMITER = ',';
const QUOTE = '"';
const CRLF = '\r\n';

/** True when a field must be quoted (contains delimiter, quote, CR, or LF). */
function needsQuoting(field: string): boolean {
  return (
    field.includes(DELIMITER) ||
    field.includes(QUOTE) ||
    field.includes('\n') ||
    field.includes('\r')
  );
}

/** Escape one field per RFC-4180. */
export function escapeField(value: string): string {
  if (!needsQuoting(value)) return value;
  return QUOTE + value.replace(/"/g, '""') + QUOTE;
}

/** Serialize a matrix of string rows to an RFC-4180 CSV document (CRLF line endings). */
export function serializeCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(escapeField).join(DELIMITER)).join(CRLF);
}

/**
 * Parse an RFC-4180 CSV document back into a matrix of string rows. Handles quoted fields with
 * embedded delimiters, doubled quotes, and CR/LF newlines. The inverse of {@link serializeCsv} for
 * any data it produced (lossless round-trip).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const endField = (): void => {
    row.push(field);
    field = '';
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < n) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === QUOTE) {
        if (text[i + 1] === QUOTE) {
          field += QUOTE;
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === QUOTE) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === DELIMITER) {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r') {
      // Consume CRLF or a lone CR as one row terminator.
      endRow();
      i += text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      endRow();
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  // Flush the final field/row (no trailing newline).
  endRow();
  return rows;
}
