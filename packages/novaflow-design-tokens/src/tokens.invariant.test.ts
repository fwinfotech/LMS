import { describe, expect, it } from 'vitest';

import { THEMES } from './themes';
import { THEMED_TOKENS } from './tokens';

/**
 * INVARIANT token-name parity (SC-004): `light` and `dark` expose the IDENTICAL themed-token name set.
 * If a theme were missing a name, switching to it would leave that element unstyled (no CSS variable).
 * This guarantees a no-unstyled-gap theme switch.
 */
describe('INVARIANT token-name parity', () => {
  const names = Object.keys(THEMES) as (keyof typeof THEMES)[];

  it('every theme defines exactly the THEMED_TOKENS name set', () => {
    const expected = [...THEMED_TOKENS].sort();
    for (const name of names) {
      const got = Object.keys(THEMES[name]).sort();
      expect(got).toEqual(expected);
    }
  });

  it('all themes share the same key set as each other (pairwise)', () => {
    const reference = Object.keys(THEMES[names[0]!]).sort();
    for (const name of names) {
      expect(Object.keys(THEMES[name]).sort()).toEqual(reference);
    }
  });

  it('no themed token has an empty value in any theme', () => {
    for (const name of names) {
      for (const [token, value] of Object.entries(THEMES[name])) {
        expect(value, `${name}.${token}`).toBeTruthy();
      }
    }
  });
});
