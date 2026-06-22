import { THEME_NAMES,type ThemeName } from '@repo/novaflow-design-tokens';
import { type ReactNode, useEffect, useState } from 'react';

import { type ThemeMode, useTheme } from './use-theme';

/**
 * Applies the active theme by setting `[data-theme]` on the document root (FR-009). Switching is
 * INSTANT and reload-free — it flips a single CSS-variable scope, no React remount. In `system` mode
 * it follows `prefers-color-scheme` live. The chosen mode round-trips through the preference node.
 */
function systemTheme(): ThemeName {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Resolve a mode to a concrete theme name. */
export function resolveTheme(mode: ThemeMode): ThemeName {
  if (mode === 'system') return systemTheme();
  return THEME_NAMES.includes(mode) ? mode : 'dark';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { mode } = useTheme();
  const [system, setSystem] = useState<ThemeName>(systemTheme);

  // Follow OS appearance changes while in system mode (no reload).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystem(mq.matches ? 'light' : 'dark');
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const theme: ThemeName = mode === 'system' ? system : resolveTheme(mode);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
  }, [theme]);

  return <>{children}</>;
}
