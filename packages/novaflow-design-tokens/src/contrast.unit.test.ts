import { describe, expect, it } from 'vitest';

import { AA_LARGE, AA_NORMAL, contrastRatio } from './contrast';
import { type ThemeName, THEMES } from './themes';

/**
 * UNIT contrast (FR-012/SC-004): every shipped theme's text/UI foreground-background pairs meet
 * WCAG 2.1 AA — 4.5:1 for normal text, 3:1 for large text and UI components.
 */
describe('UNIT contrast — WCAG 2.1 AA', () => {
  const themes = Object.keys(THEMES) as ThemeName[];

  // Normal-text pairs: 4.5:1.
  const normalText: Array<[fg: string, bg: string]> = [
    ['text', 'bg'],
    ['text', 'surface'],
    ['text', 'surfaceAlt'],
    ['textMuted', 'bg'],
    ['textMuted', 'surface'],
  ];

  // On-accent / on-danger text: 4.5:1 (these label buttons).
  const onColor: Array<[fg: string, bg: string]> = [
    ['accentText', 'accent'],
    ['dangerText', 'danger'],
  ];

  // UI / large-text pairs (borders, accents-as-text, success): 3:1.
  const largeOrUi: Array<[fg: string, bg: string]> = [
    ['accent', 'bg'],
    ['accent', 'surface'],
    ['success', 'surface'],
    ['focusRing', 'surface'],
  ];

  for (const theme of themes) {
    const t = THEMES[theme];

    it.each(normalText)(`${theme}: %s on %s ≥ ${AA_NORMAL}:1`, (fg, bg) => {
      expect(contrastRatio(t[fg as keyof typeof t], t[bg as keyof typeof t])).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it.each(onColor)(`${theme}: %s on %s ≥ ${AA_NORMAL}:1`, (fg, bg) => {
      expect(contrastRatio(t[fg as keyof typeof t], t[bg as keyof typeof t])).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it.each(largeOrUi)(`${theme}: %s on %s ≥ ${AA_LARGE}:1`, (fg, bg) => {
      expect(contrastRatio(t[fg as keyof typeof t], t[bg as keyof typeof t])).toBeGreaterThanOrEqual(AA_LARGE);
    });
  }

  it('contrastRatio is symmetric and bounded', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 0);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
  });
});
