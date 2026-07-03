import { describe, expect, it } from 'vitest';

import { mapConsents } from './consent';
import { mapTicketDetail, mapTickets } from './support';

const garbage: unknown[] = [
  null,
  undefined,
  0,
  'x',
  true,
  [],
  {},
  { data: null },
  { data: 'no' },
  { data: { items: 'bad' } },
];

/** ENVELOPE-SAFE: support + consent mappers never throw on a malformed body. */
describe('support/consent ENVELOPE-SAFE invariant', () => {
  it('never throws and returns valid shapes', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapTickets(g))).toBe(true);
      expect(Array.isArray(mapConsents(g))).toBe(true);
      const detail = mapTicketDetail(g);
      expect(detail === null || Array.isArray(detail.replies)).toBe(true);
    }
  });
});
