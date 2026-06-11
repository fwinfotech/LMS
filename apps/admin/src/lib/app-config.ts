/**
 * Current platform terms version collected at sign-up (FR-041). Mirrors the
 * API's TERMS_CURRENT_VERSION; override per environment with
 * VITE_TERMS_VERSION. Recorded decision: there is no public terms endpoint
 * in the 001 contract, so the SPA carries the version as build config.
 */
const envTermsVersion: unknown = import.meta.env.VITE_TERMS_VERSION;

export const TERMS_CURRENT_VERSION: string =
  typeof envTermsVersion === 'string' && envTermsVersion !== ''
    ? envTermsVersion
    : '2026-06-01';

/** Locale-aware timestamp rendering for audit/session/expiry surfaces. */
export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}
