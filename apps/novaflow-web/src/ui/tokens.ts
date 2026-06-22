import { tokenVar } from '@repo/novaflow-design-tokens';

/**
 * Typed `var(--nf-…)` references for every design token (FR-008). Components import `t` and read style
 * values from named tokens only — never a raw hex/pixel literal (the no-style-literals lint rule + the
 * token-lint test enforce this). The token NAMES live in @repo/novaflow-design-tokens (shared core).
 */
export const t = {
  // color
  bg: tokenVar('bg'),
  surface: tokenVar('surface'),
  surfaceAlt: tokenVar('surfaceAlt'),
  border: tokenVar('border'),
  text: tokenVar('text'),
  textMuted: tokenVar('textMuted'),
  accent: tokenVar('accent'),
  accentText: tokenVar('accentText'),
  danger: tokenVar('danger'),
  dangerText: tokenVar('dangerText'),
  success: tokenVar('success'),
  warning: tokenVar('warning'),
  focusRing: tokenVar('focusRing'),
  overlay: tokenVar('overlay'),
  // space
  space0: tokenVar('space0'),
  space1: tokenVar('space1'),
  space2: tokenVar('space2'),
  space3: tokenVar('space3'),
  space4: tokenVar('space4'),
  space5: tokenVar('space5'),
  space6: tokenVar('space6'),
  // radius
  radiusSm: tokenVar('radiusSm'),
  radiusMd: tokenVar('radiusMd'),
  radiusLg: tokenVar('radiusLg'),
  radiusFull: tokenVar('radiusFull'),
  // typography
  fontXs: tokenVar('fontXs'),
  fontSm: tokenVar('fontSm'),
  fontMd: tokenVar('fontMd'),
  fontLg: tokenVar('fontLg'),
  fontXl: tokenVar('fontXl'),
  // elevation
  elevation0: tokenVar('elevation0'),
  elevation1: tokenVar('elevation1'),
  elevation2: tokenVar('elevation2'),
  // z-index
  zBase: tokenVar('zBase'),
  zNav: tokenVar('zNav'),
  zOverlay: tokenVar('zOverlay'),
  zModal: tokenVar('zModal'),
  zToast: tokenVar('zToast'),
} as const;

/** Status color tokens for board columns / chips (themed where possible). */
export const STATUS_TOKEN: Record<string, string> = {
  open: t.textMuted,
  in_progress: t.accent,
  blocked: t.danger,
  done: t.success,
};

/** Shared visible focus-ring style (FR-014). Applied to interactive primitives. */
export const focusRing = {
  outline: `2px solid ${t.focusRing}`,
  outlineOffset: '2px',
} as const;
