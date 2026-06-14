import { DEFAULT_LOCALE, isSupportedLocale } from './locales';

export interface LocaleSignals {
  /** An explicit per-request choice (e.g. ?lang= or a header). */
  explicit?: string | null;
  /** The person's saved profile preference (owned by 010). */
  profile?: string | null;
  /** The device/connection signal (Accept-Language header). */
  acceptLanguage?: string | null;
}

const baseLanguage = (tag: string): string => (tag.split('-')[0] ?? tag).trim().toLowerCase();

const parseAcceptLanguage = (header: string): string[] =>
  header
    .split(',')
    .map((part) => part.split(';')[0]?.trim() ?? '')
    .filter((tag) => tag.length > 0);

/** Effective language: explicit → profile → device signal → platform default English (FR-003/FR-005). */
export const resolveLocale = (signals: LocaleSignals): string => {
  const candidates = [
    signals.explicit,
    signals.profile,
    ...(signals.acceptLanguage !== undefined && signals.acceptLanguage !== null
      ? parseAcceptLanguage(signals.acceptLanguage)
      : []),
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const lang = baseLanguage(candidate);
    if (isSupportedLocale(lang)) return lang;
  }
  return DEFAULT_LOCALE;
};
