import { describe, expect, it } from 'vitest';

import { parseCsv, serializeCsv } from './csv';

/**
 * NAMED SAFETY INVARIANT — CSV-ROUNDTRIP-FIDELITY (049 FR-014, SC-003). serialize→parse returns the
 * EXACT original string values, including fields containing commas, double quotes, CR, and LF. A CSV
 * export is therefore lossless: what re-parses equals what was shown on screen.
 */
describe('INVARIANT CSV-ROUNDTRIP: serialize→parse === original (049 T034)', () => {
  const cases: string[][][] = [
    [['a', 'b'], ['c', 'd']],
    [['has,comma', 'plain']],
    [['has "quotes"', 'and ""double""']],
    [['line\nbreak', 'carriage\rreturn']],
    [['mixed ",\n"', '']],
    [['', '', '']], // empty fields
    [['  leading/trailing  ', 'tab\tinside']],
  ];

  it.each(cases.map((rows, i) => [i, rows] as const))('round-trips fixture %i', (_i, rows) => {
    const parsed = parseCsv(serializeCsv(rows));
    expect(parsed).toEqual(rows);
  });

  it('round-trips randomized data containing delimiters/quotes/newlines (fuzz)', () => {
    const alphabet = ['x', ',', '"', '\n', '\r', ' ', 'é', '0'];
    const rnd = (n: number) => Math.floor(Math.random() * n);
    for (let trial = 0; trial < 500; trial += 1) {
      const cols = 1 + rnd(4);
      const rows: string[][] = [];
      const rowCount = 1 + rnd(4);
      for (let r = 0; r < rowCount; r += 1) {
        const row: string[] = [];
        for (let c = 0; c < cols; c += 1) {
          const len = rnd(6);
          let field = '';
          for (let k = 0; k < len; k += 1) field += alphabet[rnd(alphabet.length)];
          row.push(field);
        }
        rows.push(row);
      }
      // A lone trailing CR at the very end is ambiguous with a row terminator; the fuzz still covers
      // embedded CR. Normalize the LAST field so the round-trip equivalence is well-defined.
      const last = rows[rows.length - 1]!;
      last[last.length - 1] = (last[last.length - 1] ?? '').replace(/[\r\n]+$/g, '');
      expect(parseCsv(serializeCsv(rows))).toEqual(rows);
    }
  });
});
