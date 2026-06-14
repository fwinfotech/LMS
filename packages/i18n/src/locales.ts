export interface AvailableLocale {
  readonly code: string;
  readonly name: string;
}

/** Centrally-defined set of available languages (FR-002/FR-009). Structured for more later. */
export const AVAILABLE_LOCALES: readonly AvailableLocale[] = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'हिन्दी' },
];

export const DEFAULT_LOCALE = 'en';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_CURRENCY = 'INR';

export const isSupportedLocale = (code: string): boolean =>
  AVAILABLE_LOCALES.some((l) => l.code === code);
