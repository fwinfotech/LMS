import type { LocaleId } from './resolve';

export type Direction = 'ltr' | 'rtl';

/** RTL locale base tags (FR-023). None of the bundled locales is RTL, but the resolver is structural. */
const RTL_LOCALES = new Set(['ar', 'he', 'fa', 'ur']);

/** Resolve the text direction for a locale. Structural RTL support even with no RTL locale shipped. */
export function directionFor(locale: LocaleId | string): Direction {
  const base = String(locale).split('-')[0]?.toLowerCase() ?? '';
  return RTL_LOCALES.has(base) ? 'rtl' : 'ltr';
}
