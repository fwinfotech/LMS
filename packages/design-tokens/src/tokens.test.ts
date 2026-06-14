import { describe, expect, it } from 'vitest';

import { darkColors, lightColors, motion, tokens } from './tokens';

describe('design tokens', () => {
  it('light and dark themes expose the same color keys (no forked styles)', () => {
    expect(Object.keys(lightColors).sort()).toEqual(Object.keys(darkColors).sort());
  });

  it('defines the brand primary in both themes', () => {
    expect(lightColors.primary).toBe('#4f46e5');
    expect(darkColors.primary).toBe('#818cf8');
  });

  it('ships the named motion keyframes', () => {
    expect(motion.keyframes).toContain('riseIn');
    expect(motion.keyframes).toContain('drawRing');
    expect(tokens.fonts.display).toContain('Space Grotesk');
  });
});
