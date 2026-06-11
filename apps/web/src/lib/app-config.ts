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

/**
 * Renders a UTC instant in the VIEWER's local timezone with the zone
 * indicated (R2 — the server returns UTC; the client converts to local and
 * shows which zone). Used for every meeting/occurrence/reminder time so a
 * tele-therapy practitioner and client each see the correct wall-clock.
 */
export function formatDateTimeLocal(iso: string, locale: string): string {
  // Explicit component options (not the dateStyle/timeStyle shortcuts) so the
  // zone name can be included — ECMA-402 forbids mixing *Style with
  // timeZoneName.
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));
}

/** The viewer's resolved IANA timezone (sensible default for the picker). */
export function defaultTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Converts a wall-clock string (`YYYY-MM-DDTHH:mm`, from a datetime-local
 * input) interpreted in `timeZone` to a UTC ISO-8601 instant — so a SCHEDULED
 * `startsAt` is timezone-aware regardless of the browser's own zone (R2). Uses
 * the `Intl` offset of the target zone; no extra dependency. Returns null if
 * the input is empty/unparseable (the form's Zod guard surfaces the error).
 */
export function wallClockToUtcIso(
  wallClock: string,
  timeZone: string,
): string | null {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(wallClock);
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
  // Treat the wall-clock as if it were UTC, then correct by the target zone's
  // offset at that instant (two-pass handles the offset's own dependence on
  // the date — sufficient outside the rare DST-transition minute).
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
  const parts = dtf.formatToParts(new Date(utcMs));
  const lookup = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');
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
