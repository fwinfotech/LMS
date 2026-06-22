import { useCallback } from 'react';

import { usePreferences } from '../preferences/use-preferences';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface ThemeApi {
  /** The user's chosen mode (light | dark | system). */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** True if the chosen mode could not be persisted (it still applies locally). */
  persistError: boolean;
}

/** Read/set the account theme mode via the preference node (FR-009/FR-010). */
export function useTheme(): ThemeApi {
  const prefs = usePreferences();
  const mode: ThemeMode = prefs.values.themeMode ?? 'system';
  const setMode = useCallback((m: ThemeMode) => prefs.set({ themeMode: m }), [prefs]);
  return { mode, setMode, persistError: prefs.persistError };
}
