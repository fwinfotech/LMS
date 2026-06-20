import { describe, expect, it } from 'vitest';
import {
  InteropCsvError,
  parseImportCsv,
  type ParsedImportRowOk,
} from './interop-csv.js';

/**
 * Feature 039 (T008) — pure CSV parse/validate/sha256 unit tests. No DB, no network.
 * Proves: per-kind column schemas, per-row VALID/INVALID with PII-free error codes, the
 * deterministic per-row + whole-CSV sha256, and the whole-CSV failure modes.
 */

describe('parseImportCsv — CLIENT_ROSTER (member-invitation target)', () => {
  it('validates rows + lowercases the email + computes hashes', () => {
    const csv = 'email\nAlice@Example.com\nbob@example.com\n';
    const result = parseImportCsv(csv, 'CLIENT_ROSTER', 1000);
    expect(result.kind).toBe('CLIENT_ROSTER');
    expect(result.totalRows).toBe(2);
    expect(result.validRows).toBe(2);
    expect(result.invalidRows).toBe(0);
    const first = result.rows[0] as ParsedImportRowOk;
    expect(first.valid).toBe(true);
    expect(first.fields).toEqual({ kind: 'CLIENT_ROSTER', email: 'alice@example.com' });
    expect(first.rowSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('flags an invalid email as INVALID_EMAIL (PII-free code, no raw value)', () => {
    const csv = 'email\nnot-an-email\n';
    const result = parseImportCsv(csv, 'CLIENT_ROSTER', 1000);
    expect(result.validRows).toBe(0);
    expect(result.invalidRows).toBe(1);
    const row = result.rows[0];
    expect(row).toBeDefined();
    if (row !== undefined && !row.valid) {
      expect(row.errorCode).toBe('INVALID_EMAIL');
      // The error code carries NO PII — the offending value is not present.
      expect(JSON.stringify(row)).not.toContain('not-an-email');
    } else {
      throw new Error('expected an invalid row');
    }
  });

  it('flags a missing email cell as MISSING_REQUIRED_FIELD', () => {
    const csv = 'email,note\n,hello\n';
    const result = parseImportCsv(csv, 'CLIENT_ROSTER', 1000);
    const row = result.rows[0];
    expect(row).toBeDefined();
    if (row !== undefined && !row.valid) {
      expect(row.errorCode).toBe('MISSING_REQUIRED_FIELD');
    } else {
      throw new Error('expected an invalid row');
    }
  });

  it('throws MISSING_HEADER_COLUMN when the email column is absent', () => {
    expect(() => parseImportCsv('name\nAlice\n', 'CLIENT_ROSTER', 1000)).toThrow(
      InteropCsvError,
    );
  });
});

describe('parseImportCsv — STUDENT_ROSTER (cohort-enrollment target)', () => {
  it('validates display_name + an optional account_id (uuid)', () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const csv = `display_name,account_id\nDana,${uuid}\nEli,\n`;
    const result = parseImportCsv(csv, 'STUDENT_ROSTER', 1000);
    expect(result.validRows).toBe(2);
    const dana = result.rows[0] as ParsedImportRowOk;
    expect(dana.fields).toEqual({
      kind: 'STUDENT_ROSTER',
      displayName: 'Dana',
      accountId: uuid,
    });
    const eli = result.rows[1] as ParsedImportRowOk;
    expect(eli.fields).toEqual({
      kind: 'STUDENT_ROSTER',
      displayName: 'Eli',
      accountId: null,
    });
  });

  it('flags a malformed account_id as INVALID_FIELD', () => {
    const csv = 'display_name,account_id\nDana,not-a-uuid\n';
    const result = parseImportCsv(csv, 'STUDENT_ROSTER', 1000);
    const row = result.rows[0];
    expect(row).toBeDefined();
    if (row !== undefined && !row.valid) {
      expect(row.errorCode).toBe('INVALID_FIELD');
    } else {
      throw new Error('expected an invalid row');
    }
  });
});

describe('parseImportCsv — GUEST_LIST (guest-authorization target)', () => {
  it('validates display_name', () => {
    const csv = 'display_name\nWitness One\n';
    const result = parseImportCsv(csv, 'GUEST_LIST', 1000);
    expect(result.validRows).toBe(1);
    const row = result.rows[0] as ParsedImportRowOk;
    expect(row.fields).toEqual({ kind: 'GUEST_LIST', displayName: 'Witness One' });
  });
});

describe('parseImportCsv — determinism + whole-CSV failure modes', () => {
  it('is deterministic — the same CSV yields the same sourceSha256 + rowSha256s', () => {
    const csv = 'email\nalice@example.com\nbob@example.com\n';
    const a = parseImportCsv(csv, 'CLIENT_ROSTER', 1000);
    const b = parseImportCsv(csv, 'CLIENT_ROSTER', 1000);
    expect(a.sourceSha256).toBe(b.sourceSha256);
    expect(a.rows.map((r) => r.rowSha256)).toEqual(b.rows.map((r) => r.rowSha256));
  });

  it('a different CSV yields a different sourceSha256', () => {
    const a = parseImportCsv('email\nalice@example.com\n', 'CLIENT_ROSTER', 1000);
    const b = parseImportCsv('email\nbob@example.com\n', 'CLIENT_ROSTER', 1000);
    expect(a.sourceSha256).not.toBe(b.sourceSha256);
  });

  it('handles RFC-4180 quoting (commas inside quotes preserved)', () => {
    const csv = 'display_name\n"Doe, Jane"\n';
    const result = parseImportCsv(csv, 'GUEST_LIST', 1000);
    const row = result.rows[0] as ParsedImportRowOk;
    expect(row.fields).toEqual({ kind: 'GUEST_LIST', displayName: 'Doe, Jane' });
  });

  it('throws EMPTY_CSV for an empty body', () => {
    expect(() => parseImportCsv('', 'CLIENT_ROSTER', 1000)).toThrow(InteropCsvError);
  });

  it('throws TOO_MANY_ROWS over the bound', () => {
    const csv = 'email\n' + 'a@b.com\nc@d.com\n';
    expect(() => parseImportCsv(csv, 'CLIENT_ROSTER', 1)).toThrow(InteropCsvError);
  });
});
