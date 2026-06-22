import type { ThemedToken } from './tokens';

/**
 * Theme value maps (FR-009). `light` and `dark` map the IDENTICAL themed-token name set to different
 * concrete values. Token-name parity is asserted by tokens.invariant.test.ts; every text/UI
 * foreground-background pair is asserted ≥ WCAG 2.1 AA by contrast.unit.test.ts.
 */
export type ThemeName = 'light' | 'dark';

export type ThemeMap = Record<ThemedToken, string>;

const dark: ThemeMap = {
  bg: '#0f1115',
  surface: '#171a21',
  surfaceAlt: '#1e222b',
  border: '#39414f',
  text: '#e6e9ef',
  textMuted: '#aab2c0',
  accent: '#5b8cff',
  accentText: '#0a0d14',
  danger: '#ff6b6b',
  dangerText: '#1a0606',
  success: '#4caf78',
  warning: '#d9a441',
  focusRing: '#8fb0ff',
  overlay: 'rgba(0, 0, 0, 0.6)',
  elevation0: 'none',
  elevation1: '0 1px 2px rgba(0, 0, 0, 0.4)',
  elevation2: '0 4px 12px rgba(0, 0, 0, 0.5)',
};

const light: ThemeMap = {
  bg: '#f5f6f8',
  surface: '#ffffff',
  surfaceAlt: '#eceef2',
  border: '#c4cad4',
  text: '#1a1d24',
  textMuted: '#545b69',
  accent: '#2456d6',
  accentText: '#ffffff',
  danger: '#c62828',
  dangerText: '#ffffff',
  success: '#1b7a4b',
  warning: '#9a6b00',
  focusRing: '#1846b8',
  overlay: 'rgba(15, 17, 21, 0.45)',
  elevation0: 'none',
  elevation1: '0 1px 2px rgba(15, 17, 21, 0.12)',
  elevation2: '0 4px 12px rgba(15, 17, 21, 0.18)',
};

export const THEMES: Record<ThemeName, ThemeMap> = { light, dark };

export const THEME_NAMES: readonly ThemeName[] = ['light', 'dark'];
