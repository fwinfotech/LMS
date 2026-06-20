/**
 * 047 — per-language analyzer selection (Clarification 1, FR-006). English and Hindi ship with dedicated
 * analysis at launch; every other locale falls back to a neutral analyzer. The dedicated set is
 * config-driven (SEARCH_DEDICATED_ANALYZERS) so regional languages can be enabled without a code change.
 *
 * Honesty note: Postgres ships a real `english` stemming config, but NO Hindi stemmer. "Dedicated" Hindi
 * therefore means a `simple`, accent- and case-folded (unaccent) analyzer that matches Hindi word-for-word
 * rather than transliterating it into the English stemmer — the documented neutral fallback applied to it.
 * The locale label (`hi`) is still tracked so a real Hindi analyzer can be swapped in later without a data
 * migration. Any locale not in the dedicated set is labelled `neutral` and uses the same `simple` config.
 */
export const analyzerLocaleFor = (
  language: string | undefined,
  dedicatedAnalyzers: readonly string[],
): string => {
  const lang = (language ?? '').trim().toLowerCase();
  if (lang.length === 0) return 'neutral';
  return dedicatedAnalyzers.map((d) => d.toLowerCase()).includes(lang) ? lang : 'neutral';
};

/** The Postgres ts config used for an analyzer locale: only English has a real stemmer (D6). */
export const tsConfigFor = (analyzerLocale: string): 'english' | 'simple' =>
  analyzerLocale === 'en' ? 'english' : 'simple';
