/** Lumen design tokens — single source of truth (Art. XVI). Values mirror references/design-system.md. */

export const lightColors = {
  bg: '#f5f7fc',
  surface: '#ffffff',
  surface2: '#f3f5fb',
  inset: '#eef1f8',
  border: '#e8eaf3',
  borderStrong: '#dde0ec',
  text: '#161a27',
  muted: '#5d6478',
  faint: '#969db2',
  primary: '#4f46e5',
  primary2: '#6366f1',
  primaryWeak: '#eef0ff',
  onPrimary: '#ffffff',
  accent: '#0ea5e9',
  accentWeak: '#e7f6fe',
  success: '#15a34a',
  successWeak: '#e6f6ec',
  warn: '#d97706',
  warnWeak: '#fdf1e2',
  danger: '#e11d48',
  dangerWeak: '#fdebef',
  ring: 'rgba(79,70,229,0.18)',
  topbar: 'rgba(255,255,255,0.72)',
} as const;

export const darkColors = {
  bg: '#0c0f18',
  surface: '#151a26',
  surface2: '#1b2130',
  inset: '#10141e',
  border: '#262d3d',
  borderStrong: '#313a4e',
  text: '#eef1fa',
  muted: '#9aa3ba',
  faint: '#606a80',
  primary: '#818cf8',
  primary2: '#a5b4fc',
  primaryWeak: '#1e2236',
  onPrimary: '#0b0d16',
  accent: '#38bdf8',
  accentWeak: '#10283a',
  success: '#34d399',
  successWeak: '#10261c',
  warn: '#fbbf24',
  warnWeak: '#2a2110',
  danger: '#fb7185',
  dangerWeak: '#2a1118',
  ring: 'rgba(129,140,248,0.22)',
  topbar: 'rgba(16,20,30,0.6)',
} as const;

export type ColorToken = keyof typeof lightColors;
export type ColorTokens = Record<ColorToken, string>;

export const fonts = {
  body: "'Plus Jakarta Sans', system-ui, sans-serif",
  display: "'Space Grotesk', sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
} as const;

export const radii = { sm: 8, md: 11, lg: 14, xl: 18, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, '2xl': 32 } as const;

/** The motion system (Art. XVI) — keyframe names ported from the Lumen source; suppressed under reduced-motion. */
export const motion = {
  durationMs: { fast: 280, base: 400 },
  easing: 'cubic-bezier(0.2,0.7,0.2,1)',
  keyframes: [
    'riseIn',
    'popIn',
    'growX',
    'growY',
    'drawRing',
    'floatY',
    'blob',
    'pulse',
    'shimmer',
    'slideL',
    'fadeIn',
    'frameIn',
  ],
} as const;

export const tokens = {
  light: lightColors,
  dark: darkColors,
  fonts,
  radii,
  space,
  motion,
} as const;

export type Theme = 'light' | 'dark';
