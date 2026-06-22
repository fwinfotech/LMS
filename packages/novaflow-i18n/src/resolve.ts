import type { Catalog, MessageKey, PartialCatalog } from './catalog';
import { en } from './locales/en';
import { es } from './locales/es';
import { pseudo } from './locales/pseudo';

export type LocaleId = 'en' | 'es' | 'pseudo';

export const DEFAULT_LOCALE: LocaleId = 'en';

export const SUPPORTED_LOCALES: readonly LocaleId[] = ['en', 'es', 'pseudo'];

/** The default catalog defines every key; others may be partial and fall back to it. */
const CATALOGS: Record<LocaleId, Catalog | PartialCatalog> = {
  en,
  es,
  pseudo,
};

/** Type guard for a supported locale id. */
export function isLocale(value: unknown): value is LocaleId {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Resolve a requested locale (e.g. from a preference or a browser tag like `es-MX`) to a supported
 * locale id, falling back to the default. Never throws.
 */
export function resolveLocale(requested: string | null | undefined): LocaleId {
  if (!requested) return DEFAULT_LOCALE;
  if (isLocale(requested)) return requested;
  const base = requested.split('-')[0]?.toLowerCase();
  if (base && isLocale(base)) return base;
  return DEFAULT_LOCALE;
}

/**
 * Resolve a message for a key in a locale. A missing key NEVER yields a raw key or blank — it falls
 * back to the default-locale string (FR-022/SC-007). Optional `{placeholder}` substitution is applied.
 */
export function resolveMessage(
  locale: LocaleId,
  key: MessageKey,
  values?: Record<string, string | number>,
): string {
  const catalog = CATALOGS[locale];
  const raw = catalog[key] ?? en[key];
  return interpolate(raw, values);
}

function interpolate(template: string, values?: Record<string, string | number>): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/** The flattened messages object for a locale, with every default key filled in (for react-intl). */
export function messagesFor(locale: LocaleId): Catalog {
  const catalog = CATALOGS[locale];
  const merged = { ...en } as Catalog;
  for (const [key, value] of Object.entries(catalog)) {
    if (value !== undefined) merged[key as MessageKey] = value;
  }
  return merged;
}
