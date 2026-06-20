import { ValidationFailedError } from '@repo/shared-kernel';

/** Ticket categories (054, FR-005/007). Closed enum validated at the boundary (Art. XVIII). */
export const TICKET_CATEGORIES = ['account', 'billing', 'content', 'technical', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const isTicketCategory = (v: string): v is TicketCategory =>
  (TICKET_CATEGORIES as readonly string[]).includes(v);

export const assertTicketCategory = (v: string): TicketCategory => {
  if (!isTicketCategory(v)) {
    throw new ValidationFailedError('Unknown ticket category', [
      { field: 'category', message: `must be one of ${TICKET_CATEGORIES.join(', ')}` },
    ]);
  }
  return v;
};

/** Feedback kinds (054, FR-012). Closed enum. */
export const FEEDBACK_KINDS = ['suggestion', 'praise', 'complaint'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const isFeedbackKind = (v: string): v is FeedbackKind =>
  (FEEDBACK_KINDS as readonly string[]).includes(v);

export const assertFeedbackKind = (v: string): FeedbackKind => {
  if (!isFeedbackKind(v)) {
    throw new ValidationFailedError('Unknown feedback kind', [
      { field: 'kind', message: `must be one of ${FEEDBACK_KINDS.join(', ')}` },
    ]);
  }
  return v;
};

/** Supported help-content locales (054, FR-003). `en` is the platform primary / fallback language. */
export const SUPPORTED_LOCALES = ['en', 'hi'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const PRIMARY_LOCALE: Locale = 'en';

export const isLocale = (v: string): v is Locale =>
  (SUPPORTED_LOCALES as readonly string[]).includes(v);

/** Resolve a possibly-unknown locale request to a supported `Locale`, defaulting to the primary. */
export const resolveLocale = (requested?: string | null): Locale => {
  if (requested && isLocale(requested)) return requested;
  // Accept a BCP-47 region tag like `hi-IN` by taking the primary subtag.
  const short = requested?.split('-')[0]?.toLowerCase();
  if (short && isLocale(short)) return short;
  return PRIMARY_LOCALE;
};

/**
 * Select the best translation for a requested locale from a set keyed by locale, falling back to the
 * platform primary `en` when the requested locale is absent (Art. XV, FR-003/SC-007).
 */
export const selectTranslation = <T>(
  byLocale: ReadonlyMap<string, T>,
  requested: Locale,
): T | null => byLocale.get(requested) ?? byLocale.get(PRIMARY_LOCALE) ?? null;
