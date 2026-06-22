import { type LocaleId, resolveLocale } from '@repo/novaflow-i18n';
import { useCallback } from 'react';

import { usePreferences } from '../preferences/use-preferences';

export interface LocaleApi {
  locale: LocaleId;
  setLocale: (locale: LocaleId) => void;
  persistError: boolean;
}

/** Read/set the account locale via the preference node (FR-020). */
export function useLocale(): LocaleApi {
  const prefs = usePreferences();
  const locale = resolveLocale(prefs.values.locale);
  const setLocale = useCallback((l: LocaleId) => prefs.set({ locale: l }), [prefs]);
  return { locale, setLocale, persistError: prefs.persistError };
}
