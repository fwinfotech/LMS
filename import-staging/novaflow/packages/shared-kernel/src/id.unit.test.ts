import { describe, expect, it } from 'vitest';

import { isUuid, uuidv7 } from './id';

describe('uuidv7', () => {
  it('produces a well-formed v7 uuid (version + variant nibbles)', () => {
    const id = uuidv7({ now: 1_700_000_000_000, random: () => 0.5 });
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe('7'); // version nibble
    expect(['8', '9', 'a', 'b']).toContain(id[19]); // variant nibble
  });

  it('is unique across many generations', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5000; i += 1) seen.add(uuidv7());
    expect(seen.size).toBe(5000);
  });

  it('sorts in timestamp order (time-sortable prefix)', () => {
    const a = uuidv7({ now: 1_700_000_000_000, random: () => 0.1 });
    const b = uuidv7({ now: 1_700_000_001_000, random: () => 0.9 });
    const c = uuidv7({ now: 1_700_000_002_000, random: () => 0.1 });
    expect([c, a, b].sort()).toEqual([a, b, c]);
  });

  it('isUuid rejects non-uuids', () => {
    expect(isUuid('nope')).toBe(false);
    expect(isUuid(42)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});
