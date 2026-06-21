/**
 * Feature 017 (T031/T023) — exhaustive engine unit suite for the accessibility-safe
 * theme engine (US2). Proves: an already-AA palette is applied as-chosen (zero
 * adjustments); a sub-AA pair is clamped/derived to AA with a named adjustment; every
 * derived token pair meets AA (4.5:1 text / 3:1 essential UI); a pathological palette
 * is reported `safe:false` with the offending token; each starter theme is AA with
 * zero adjustments.
 */
import { describe, expect, it } from 'vitest';

import { STARTER_THEMES } from './starter-themes.js';
import {
  contrastRatio,
  deriveAppliedTheme,
  normalizeHex,
  type ThemeTokens,
} from './theme-engine.js';

const AA_TEXT = 4.5;
const AA_UI = 3;

/** Assert every required participant-facing pair clears its AA threshold. */
function expectTokensAreAA(tokens: ThemeTokens): void {
  expect(contrastRatio(tokens.onSurface, tokens.surface)).toBeGreaterThanOrEqual(AA_TEXT);
  expect(contrastRatio(tokens.onPrimary, tokens.primary)).toBeGreaterThanOrEqual(AA_TEXT);
  expect(contrastRatio(tokens.onAccent, tokens.accent)).toBeGreaterThanOrEqual(AA_TEXT);
  expect(contrastRatio(tokens.primary, tokens.surface)).toBeGreaterThanOrEqual(AA_UI);
  expect(contrastRatio(tokens.focus, tokens.surface)).toBeGreaterThanOrEqual(AA_UI);
}

describe('normalizeHex', () => {
  it('accepts 3- and 6-digit hex, rejects malformed', () => {
    expect(normalizeHex('#abc')).toBe('#aabbcc');
    expect(normalizeHex('#1F5FBF')).toBe('#1f5fbf');
    expect(normalizeHex('1f5fbf')).toBeNull();
    expect(normalizeHex('#zzzzzz')).toBeNull();
    expect(normalizeHex('#12345')).toBeNull();
  });
});

describe('deriveAppliedTheme — already-AA palette (US2-AS1)', () => {
  it('applies a strong palette as chosen with zero adjustments', () => {
    const applied = deriveAppliedTheme({
      primary: '#1f5fbf',
      accent: '#0a7c5a',
      surface: '#ffffff',
    });
    expect(applied.safe).toBe(true);
    expect(applied.adjustments).toHaveLength(0);
    expect(applied.tokens.primary).toBe('#1f5fbf');
    expectTokensAreAA(applied.tokens);
  });
});

describe('deriveAppliedTheme — sub-AA pair is clamped (US2-AS2/AS3, FR-006/SC-002/SC-003)', () => {
  it('derives a too-pale primary on white to AA and records a named adjustment', () => {
    const palePrimary = '#9fd0ff'; // ~1.6:1 on white — fails 3:1 essential UI
    const applied = deriveAppliedTheme({ primary: palePrimary, surface: '#ffffff' });
    expect(applied.safe).toBe(true);
    expectTokensAreAA(applied.tokens);
    // The applied primary differs from the intent and is recorded.
    expect(applied.tokens.primary).not.toBe(palePrimary);
    const primaryAdj = applied.adjustments.find((a) => a.token === 'primary');
    expect(primaryAdj).toBeDefined();
    expect(primaryAdj?.reason).toBe('AA_CONTRAST');
    expect(primaryAdj?.from).toBe(palePrimary);
    expect(primaryAdj?.ratioAfter).toBeGreaterThan(primaryAdj?.ratioBefore ?? 0);
  });

  it('every derived token pair meets AA for a deliberately weak palette', () => {
    const applied = deriveAppliedTheme({
      primary: '#dddddd',
      accent: '#eeeeee',
      surface: '#fafafa',
    });
    // Either it reaches AA (clamped) or it reports unsafe — never an AA-violating "safe".
    if (applied.safe) {
      expectTokensAreAA(applied.tokens);
    } else {
      expect(applied.unsafeToken).toBeDefined();
    }
  });
});

describe('deriveAppliedTheme — pathological palette (no AA derivation) → safe:false', () => {
  it('reports safe:false with the offending token when the surface has no readable text', () => {
    // A mid-grey surface gives ~ <4.5:1 for both black and white body text.
    const applied = deriveAppliedTheme({ primary: '#808080', surface: '#777777' });
    expect(applied.safe).toBe(false);
    expect(applied.unsafeToken).toBeDefined();
  });
});

describe('STARTER_THEMES are AA by default (US2-AS4)', () => {
  for (const key of Object.keys(STARTER_THEMES) as (keyof typeof STARTER_THEMES)[]) {
    it(`${key} starter yields an AA theme with zero adjustments`, () => {
      const applied = deriveAppliedTheme(STARTER_THEMES[key].palette, key);
      expect(applied.safe).toBe(true);
      expect(applied.adjustments).toHaveLength(0);
      expectTokensAreAA(applied.tokens);
    });
  }
});
