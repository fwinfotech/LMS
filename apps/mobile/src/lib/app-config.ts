/**
 * Build-time app configuration for the RN client.
 *
 * React Native has no `import.meta.env`; the base URL is resolved from
 * `process.env.API_URL` (inlined by the Metro/babel env transform when set,
 * e.g. via a `.env` + react-native-config in a later batch) with a localhost
 * default for the dev simulator/emulator. Kept as a single source of truth so
 * every screen and the api-client read the same value.
 */
const envApiUrl: unknown =
  typeof process !== 'undefined' ? process.env['API_URL'] : undefined;

export const apiBaseUrl: string =
  typeof envApiUrl === 'string' && envApiUrl !== ''
    ? envApiUrl
    : 'http://localhost:3000';

/** Locale-aware timestamp rendering (audit/session/expiry surfaces). */
export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}
