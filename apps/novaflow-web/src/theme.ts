import type { CSSProperties } from 'react';

import { STATUS_TOKEN, t } from './ui/tokens';

/**
 * Token bridge (061). The frozen dark inline-token object is gone — these names now resolve to the
 * shared `@repo/novaflow-design-tokens` CSS custom properties (`var(--nf-…)`), so the whole app re-themes
 * instantly via `[data-theme]` with NO literals here (FR-008). Existing components keep importing the
 * same names; new components should prefer the `ui/` primitives directly.
 */
export const theme = {
  bg: t.bg,
  panel: t.surface,
  panelAlt: t.surfaceAlt,
  border: t.border,
  text: t.text,
  muted: t.textMuted,
  accent: t.accent,
  accentText: t.accentText,
  danger: t.danger,
  success: t.success,
  warning: t.warning,
} as const;

export const STATUS_COLOR: Record<string, string> = STATUS_TOKEN;

export const card: CSSProperties = {
  background: t.surfaceAlt,
  border: `1px solid ${t.border}`,
  borderRadius: t.radiusMd,
  padding: `${t.space2} ${t.space3}`,
  marginBottom: t.space2,
  color: t.text,
  fontSize: t.fontSm,
};

export const button: CSSProperties = {
  background: t.accent,
  color: t.accentText,
  border: 'none',
  borderRadius: t.radiusSm,
  padding: `${t.space2} ${t.space4}`,
  cursor: 'pointer',
  fontSize: t.fontSm,
};

export const input: CSSProperties = {
  background: t.surface,
  border: `1px solid ${t.border}`,
  borderRadius: t.radiusSm,
  padding: `${t.space2} ${t.space3}`,
  color: t.text,
  fontSize: t.fontSm,
};
