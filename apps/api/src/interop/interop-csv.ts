import { createHash } from 'node:crypto';
import { z } from '@repo/shared';

/**
 * Feature 039 (T008) — the PURE CSV parse / validate / sha256 helper for the data-import
 * surface (US2, FR-006/FR-007/FR-010). Network-free, side-effect-free, DB-free: this module
 * ONLY turns a raw CSV string into a structured, per-row-validated, PII-minimized parse result.
 *
 * The DRY-RUN verdict (WOULD_CREATE / WOULD_SKIP / ERROR, FR-007) and the APPLY outcome
 * (APPLIED / SKIPPED, FR-008) are decided downstream by import.service against the live DB
 * (domain restriction, already-present skip). This helper decides ONLY structural validity
 * (a parseable, schema-valid row) and computes the integrity hashes:
 *   - `rowSha256`    — sha256 hex of the canonical row (the PII-minimized per-row reference
 *                      stored on InteropImportRow, FR-010 — never the raw email/name);
 *   - `sourceSha256` — sha256 hex of the canonical CSV (the idempotency natural key, SC-001).
 *
 * Per-kind column schemas (zod, the boundary-validation rule):
 *   - CLIENT_ROSTER  → { email } (the member-invitation target).
 *   - STUDENT_ROSTER → { displayName, accountId? } (the cohort-enrollment target).
 *   - GUEST_LIST     → { displayName } (the guest-authorization target).
 */

export type InteropImportKindValue =
  | 'CLIENT_ROSTER'
  | 'STUDENT_ROSTER'
  | 'GUEST_LIST';

/** A structurally-valid parsed row (the schema-validated, PII-minimized payload). */
export interface ParsedImportRowOk {
  readonly rowIndex: number;
  readonly rowSha256: string;
  readonly valid: true;
  /** The validated, kind-specific fields (the apply target consumes this). */
  readonly fields: ImportRowFields;
}

/** A structurally-invalid parsed row (a PII-free errorCode, never the raw value). */
export interface ParsedImportRowError {
  readonly rowIndex: number;
  readonly rowSha256: string;
  readonly valid: false;
  /** A PII-free, stable error code (never the offending email/name itself). */
  readonly errorCode: ImportRowErrorCode;
}

export type ParsedImportRow = ParsedImportRowOk | ParsedImportRowError;

/** The union of validated per-kind row fields. */
export type ImportRowFields =
  | { readonly kind: 'CLIENT_ROSTER'; readonly email: string }
  | {
      readonly kind: 'STUDENT_ROSTER';
      readonly displayName: string;
      readonly accountId: string | null;
    }
  | { readonly kind: 'GUEST_LIST'; readonly displayName: string };

/** PII-free, stable per-row error codes (FR-010). */
export type ImportRowErrorCode =
  | 'MISSING_REQUIRED_FIELD'
  | 'INVALID_EMAIL'
  | 'INVALID_FIELD'
  | 'EMPTY_ROW';

/** The whole-CSV parse outcome. */
export interface ParsedImportCsv {
  readonly kind: InteropImportKindValue;
  readonly sourceSha256: string;
  readonly rows: readonly ParsedImportRow[];
  readonly totalRows: number;
  readonly validRows: number;
  readonly invalidRows: number;
}

/** Raised when the CSV cannot be parsed at all (header missing / over the row bound). */
export class InteropCsvError extends Error {
  constructor(readonly code: InteropCsvErrorCode, message: string) {
    super(message);
    this.name = 'InteropCsvError';
  }
}

export type InteropCsvErrorCode =
  | 'EMPTY_CSV'
  | 'MISSING_HEADER_COLUMN'
  | 'TOO_MANY_ROWS';

/** A bounded, RFC-4180-lite email check (no PII in the error — only the code). */
const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .email();

/** The per-kind required header columns. */
const REQUIRED_COLUMNS: Record<InteropImportKindValue, readonly string[]> = {
  CLIENT_ROSTER: ['email'],
  STUDENT_ROSTER: ['display_name'],
  GUEST_LIST: ['display_name'],
};

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Parse one CSV line into fields (RFC-4180-lite: double-quote wrapping + "" escaping,
 * commas inside quotes preserved). Pure; no trailing-newline handling (the splitter does that).
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** Split a CSV body into non-empty physical lines (CRLF/LF tolerant). */
function splitLines(csv: string): string[] {
  return csv
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');
}

/**
 * Parse + validate a CSV string for a given import kind. PURE. Computes the per-row and
 * whole-CSV sha256. Throws {@link InteropCsvError} only for whole-CSV failures (empty,
 * missing header column, over the row bound); individual bad rows are returned as
 * `valid: false` with a PII-free errorCode (the per-row dry-run verdict basis, FR-007).
 */
export function parseImportCsv(
  csv: string,
  kind: InteropImportKindValue,
  maxRows: number,
): ParsedImportCsv {
  const allLines = splitLines(csv);
  // Drop a single trailing empty line (the common "file ends with newline" case) but keep
  // interior blank lines so their indices align (they validate as EMPTY_ROW).
  while (allLines.length > 0 && allLines[allLines.length - 1] === '') {
    allLines.pop();
  }
  if (allLines.length === 0) {
    throw new InteropCsvError('EMPTY_CSV', 'The import CSV is empty.');
  }

  const header = parseCsvLine(allLines[0] ?? '').map((h) =>
    h.trim().toLowerCase(),
  );
  for (const required of REQUIRED_COLUMNS[kind]) {
    if (!header.includes(required)) {
      throw new InteropCsvError(
        'MISSING_HEADER_COLUMN',
        `The ${kind} import CSV is missing the required '${required}' column.`,
      );
    }
  }

  const dataLines = allLines.slice(1);
  if (dataLines.length > maxRows) {
    throw new InteropCsvError(
      'TOO_MANY_ROWS',
      `The import CSV has ${dataLines.length} rows; the maximum is ${maxRows}.`,
    );
  }

  const colIndex = (name: string): number => header.indexOf(name);

  const rows: ParsedImportRow[] = [];
  for (let i = 0; i < dataLines.length; i += 1) {
    const raw = dataLines[i] ?? '';
    const cells = parseCsvLine(raw);
    // The canonical row representation hashed for the PII-minimized reference: the trimmed
    // cells joined by U+001F (unit separator), so a re-ordered/edited row is detectable.
    const canonical = cells.map((c) => c.trim()).join('');
    const rowSha256 = sha256Hex(`${kind}${i}${canonical}`);
    const row = validateRow(kind, cells, colIndex, i, rowSha256);
    rows.push(row);
  }

  const validRows = rows.filter((r) => r.valid).length;
  return {
    kind,
    // The whole-CSV idempotency key: the kind + the canonical newline-joined trimmed lines.
    sourceSha256: sha256Hex(
      `${kind}${[allLines[0], ...dataLines]
        .map((l) => l ?? '')
        .join('\n')}`,
    ),
    rows,
    totalRows: rows.length,
    validRows,
    invalidRows: rows.length - validRows,
  };
}

function cellAt(
  cells: readonly string[],
  index: number,
): string | undefined {
  if (index < 0) return undefined;
  const v = cells[index];
  return v === undefined ? undefined : v.trim();
}

function validateRow(
  kind: InteropImportKindValue,
  cells: readonly string[],
  colIndex: (name: string) => number,
  rowIndex: number,
  rowSha256: string,
): ParsedImportRow {
  const allEmpty = cells.every((c) => c.trim() === '');
  if (allEmpty) {
    return { rowIndex, rowSha256, valid: false, errorCode: 'EMPTY_ROW' };
  }

  if (kind === 'CLIENT_ROSTER') {
    const email = cellAt(cells, colIndex('email'));
    if (email === undefined || email === '') {
      return {
        rowIndex,
        rowSha256,
        valid: false,
        errorCode: 'MISSING_REQUIRED_FIELD',
      };
    }
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      return { rowIndex, rowSha256, valid: false, errorCode: 'INVALID_EMAIL' };
    }
    return {
      rowIndex,
      rowSha256,
      valid: true,
      fields: { kind: 'CLIENT_ROSTER', email: parsed.data.toLowerCase() },
    };
  }

  if (kind === 'STUDENT_ROSTER') {
    const displayName = cellAt(cells, colIndex('display_name'));
    if (displayName === undefined || displayName === '') {
      return {
        rowIndex,
        rowSha256,
        valid: false,
        errorCode: 'MISSING_REQUIRED_FIELD',
      };
    }
    if (displayName.length > 200) {
      return { rowIndex, rowSha256, valid: false, errorCode: 'INVALID_FIELD' };
    }
    const accountIdCell = cellAt(cells, colIndex('account_id'));
    const accountId =
      accountIdCell === undefined || accountIdCell === ''
        ? null
        : accountIdCell;
    if (accountId !== null && !z.string().uuid().safeParse(accountId).success) {
      return { rowIndex, rowSha256, valid: false, errorCode: 'INVALID_FIELD' };
    }
    return {
      rowIndex,
      rowSha256,
      valid: true,
      fields: { kind: 'STUDENT_ROSTER', displayName, accountId },
    };
  }

  // GUEST_LIST
  const displayName = cellAt(cells, colIndex('display_name'));
  if (displayName === undefined || displayName === '') {
    return {
      rowIndex,
      rowSha256,
      valid: false,
      errorCode: 'MISSING_REQUIRED_FIELD',
    };
  }
  if (displayName.length > 200) {
    return { rowIndex, rowSha256, valid: false, errorCode: 'INVALID_FIELD' };
  }
  return {
    rowIndex,
    rowSha256,
    valid: true,
    fields: { kind: 'GUEST_LIST', displayName },
  };
}
