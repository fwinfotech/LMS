import { describe, expect, it } from 'vitest';

import { toCsv } from './csv';

describe('toCsv', () => {
  it('emits the header in column order then one line per row', () => {
    const csv = toCsv(
      ['a', 'b'],
      [
        { a: 1, b: 2 },
        { a: 3, b: 4 },
      ],
    );
    expect(csv).toBe('a,b\n1,2\n3,4');
  });

  it('quotes fields containing commas, quotes, or newlines (RFC-4180)', () => {
    const csv = toCsv(['title'], [{ title: 'Hello, "World"\nLine2' }]);
    expect(csv).toBe('title\n"Hello, ""World""\nLine2"');
  });

  it('renders null/undefined as empty fields', () => {
    expect(toCsv(['x', 'y'], [{ x: null, y: undefined }])).toBe('x,y\n,');
  });
});
