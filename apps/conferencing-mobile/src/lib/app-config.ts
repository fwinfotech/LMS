/**
 * Build-time app configuration for the RN client.
 *
 * React Native has no `import.meta.env`; the base URL is resolved from
 * `process.env.API_URL` (inlined by the Metro/babel env transform when set,
 * e.g. via a `.env` + react-native-config in a later batch) with a localhost
 * default for the dev simulator/emulator. Kept as a single source of truth so
 * every screen and the api-client read the same value.
 */
const envApiUrl: unknown = typeof process !== 'undefined' ? process.env['API_URL'] : undefined;

export const apiBaseUrl: string =
  typeof envApiUrl === 'string' && envApiUrl !== ''
    ? envApiUrl
    : // Unified Lumen API: conferencing is served under /v1/conferencing/* (URI versioning applies /v1).
      // The folded Meetings tab + bridge resolve /me, /auth/*, /meetings against this base.
      'http://localhost:3000/v1/conferencing';

/** Locale-aware timestamp rendering (audit/session/expiry surfaces). */
export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

/** The viewer's resolved IANA timezone (sensible default for the create form). */
export function defaultTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Converts a wall-clock string (`YYYY-MM-DDTHH:mm`) interpreted in `timeZone`
 * to a UTC ISO-8601 instant — so a SCHEDULED `startsAt` is timezone-aware
 * regardless of the device's own zone (R2). Uses the `Intl` offset of the
 * target zone (Hermes ships full ICU); no extra dependency. Returns null if the
 * input is empty/unparseable (the form's Zod guard surfaces the error).
 */
export function wallClockToUtcIso(wallClock: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(wallClock);
  if (match === null) return null;
  const [, y, mo, d, h, mi, s] = match;
  const parts = [y, mo, d, h, mi, s ?? '00'].map(Number);
  const [year, month, day, hour, minute, second] = parts as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = zoneOffsetMs(asUtc, timeZone);
  const corrected = asUtc - offset;
  const offset2 = zoneOffsetMs(corrected, timeZone);
  return new Date(asUtc - offset2).toISOString();
}

/** Offset (ms) of `timeZone` at `utcMs`, i.e. localWallClock − utc. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const dtfParts = dtf.formatToParts(new Date(utcMs));
  const lookup = (type: string): number =>
    Number(dtfParts.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    lookup('year'),
    lookup('month') - 1,
    lookup('day'),
    lookup('hour') === 24 ? 0 : lookup('hour'),
    lookup('minute'),
    lookup('second'),
  );
  return asUtc - utcMs;
}
