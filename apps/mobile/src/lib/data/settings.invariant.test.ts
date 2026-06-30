import { describe, expect, it } from 'vitest';

import { mapLocales, mapPreferences, mapProfile, mapSessions } from './settings';

const garbage: unknown[] = [
  null,
  undefined,
  0,
  'x',
  true,
  [],
  {},
  { data: null },
  { data: 'nope' },
  { data: [null, 1] },
  { data: { notifications: 'bad' } },
];

/** ENVELOPE-SAFE: the settings mappers never throw on a malformed/garbage body. */
describe('settings mappers ENVELOPE-SAFE invariant', () => {
  it('mapProfile / mapPreferences always return a valid shape', () => {
    for (const g of garbage) {
      expect(typeof mapProfile(g).locale).toBe('string');
      expect(typeof mapPreferences(g).notifications.email).toBe('boolean');
    }
  });

  it('mapSessions / mapLocales always return arrays', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapSessions(g))).toBe(true);
      expect(Array.isArray(mapLocales(g))).toBe(true);
    }
  });
});
