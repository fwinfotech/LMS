import { describe, expect, it } from 'vitest';

import { nativeStyles, nativeTheme } from './native-theme';

describe('native token bridge', () => {
  it('resolves the palette for each theme', () => {
    expect(nativeTheme('light').primary).toBe('#4f46e5');
    expect(nativeTheme('dark').primary).toBe('#818cf8');
  });

  it('derives styles from tokens', () => {
    const s = nativeStyles('light');
    expect(s.card.backgroundColor).toBe('#ffffff');
    expect(s.buttonPrimary.backgroundColor).toBe('#4f46e5');
  });
});
