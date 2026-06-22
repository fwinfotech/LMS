import { QuotaExceededError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { buildCsvExport, buildPdfExport, type ReportSection } from './export';

const section = (rowCount: number): ReportSection => ({
  title: 'big',
  headers: ['id'],
  rows: Array.from({ length: rowCount }, (_, i) => [`r${i}`]),
});

const META = { title: 'Big report', filterScope: 'none', generatedAt: 0 };

/**
 * NAMED SAFETY INVARIANT — EXPORT-CAP-ENFORCED (049 FR-017, SC-008). An export whose row/element count
 * exceeds the configured cap returns a machine-readable QUOTA_EXCEEDED error (httpStatus 429,
 * reason EXPORT_TOO_LARGE) — NEVER a hang, a throw of an untyped error, or a 500. At-or-below the cap
 * succeeds.
 */
describe('INVARIANT EXPORT-CAP: oversized export → typed cap error, never a hang/500 (049 T035)', () => {
  it('CSV over the cap throws a typed QuotaExceededError', () => {
    try {
      buildCsvExport([section(11)], META, { rowCap: 10 });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(QuotaExceededError);
      const e = err as QuotaExceededError;
      expect(e.code).toBe('QUOTA_EXCEEDED');
      expect(e.httpStatus).toBe(429);
      expect((e.details as { reason?: string }).reason).toBe('EXPORT_TOO_LARGE');
    }
  });

  it('PDF over the element cap throws a typed QuotaExceededError', () => {
    expect(() => buildPdfExport([section(6)], META, { elementCap: 5 })).toThrow(QuotaExceededError);
  });

  it('exactly at the cap succeeds (boundary)', () => {
    const csv = buildCsvExport([section(10)], META, { rowCap: 10 });
    expect(csv.rowCount).toBe(10);
    const pdf = buildPdfExport([section(5)], META, { elementCap: 5 });
    expect(pdf.rowCount).toBe(5);
  });

  it('a fuzz of sizes never hangs and is typed past the cap', () => {
    const cap = 100;
    for (let trial = 0; trial < 50; trial += 1) {
      const rowCount = Math.floor(Math.random() * 250);
      const total = rowCount;
      if (total > cap) {
        expect(() => buildCsvExport([section(rowCount)], META, { rowCap: cap })).toThrow(QuotaExceededError);
      } else {
        expect(buildCsvExport([section(rowCount)], META, { rowCap: cap }).rowCount).toBe(total);
      }
    }
  });
});
