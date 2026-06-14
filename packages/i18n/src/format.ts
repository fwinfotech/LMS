import { DEFAULT_CURRENCY, DEFAULT_LOCALE } from './locales';

// Map a language to its Indian regional locale for default formatting (FR-008).
const REGION_LOCALE: Record<string, string> = { en: 'en-IN', hi: 'hi-IN' };
const intlLocale = (locale: string): string => REGION_LOCALE[locale] ?? locale;

export const formatCurrency = (
  amount: number,
  opts: { locale?: string; currency?: string } = {},
): string =>
  new Intl.NumberFormat(intlLocale(opts.locale ?? DEFAULT_LOCALE), {
    style: 'currency',
    currency: opts.currency ?? DEFAULT_CURRENCY,
  }).format(amount);

export const formatNumber = (value: number, locale: string = DEFAULT_LOCALE): string =>
  new Intl.NumberFormat(intlLocale(locale)).format(value);

/** Render a UTC instant in the viewer's timezone (Art. XV — store UTC, render local). */
export const formatDateTime = (
  instant: Date,
  opts: { timeZone: string; locale?: string },
): string =>
  new Intl.DateTimeFormat(intlLocale(opts.locale ?? DEFAULT_LOCALE), {
    timeZone: opts.timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(instant);
