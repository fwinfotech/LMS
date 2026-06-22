import type { LocaleId } from './resolve';

/**
 * Locale-aware date/number/relative-time formatting via `Intl` (FR-021). The pseudo-locale formats as
 * `en` (its purpose is string visibility, not numeric convention).
 */
function intlLocale(locale: LocaleId): string {
  return locale === 'pseudo' ? 'en' : locale;
}

export function formatNumber(locale: LocaleId, value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(intlLocale(locale), options).format(value);
}

export function formatDate(
  locale: LocaleId,
  value: Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  return new Intl.DateTimeFormat(intlLocale(locale), options).format(value);
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 1000 * 60 * 60 * 24 * 365],
  ['month', 1000 * 60 * 60 * 24 * 30],
  ['day', 1000 * 60 * 60 * 24],
  ['hour', 1000 * 60 * 60],
  ['minute', 1000 * 60],
  ['second', 1000],
];

/** Format the signed millisecond delta `from → to` as a localized relative time (e.g. "in 3 days"). */
export function formatRelativeTime(locale: LocaleId, deltaMs: number): string {
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });
  for (const [unit, ms] of RELATIVE_UNITS) {
    if (Math.abs(deltaMs) >= ms || unit === 'second') {
      return rtf.format(Math.round(deltaMs / ms), unit);
    }
  }
  return rtf.format(0, 'second');
}
