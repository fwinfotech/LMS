import { describe, expect, it } from 'vitest';

import { escapeField, parseCsv, serializeCsv } from './csv';

describe('csv RFC-4180 (049 T036)', () => {
  it('does not quote plain fields', () => {
    expect(escapeField('plain')).toBe('plain');
    expect(escapeField('123')).toBe('123');
  });

  it('quotes and escapes delimiters, quotes, and newlines', () => {
    expect(escapeField('a,b')).toBe('"a,b"');
    expect(escapeField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeField('line\nbreak')).toBe('"line\nbreak"');
  });

  it('serializes a matrix with CRLF row terminators', () => {
    expect(serializeCsv([['a', 'b'], ['c', 'd']])).toBe('a,b\r\nc,d');
  });

  it('serializes a header-only (empty analytic) export', () => {
    expect(serializeCsv([['id', 'value']])).toBe('id,value');
  });

  it('parses quoted fields with embedded delimiters and doubled quotes', () => {
    expect(parseCsv('"a,b","c""d"')).toEqual([['a,b', 'c"d']]);
  });

  it('parses empty rows and empty trailing fields', () => {
    expect(parseCsv('a,,c')).toEqual([['a', '', 'c']]);
    expect(parseCsv('x\r\n\r\ny')).toEqual([['x'], [''], ['y']]);
  });
});
