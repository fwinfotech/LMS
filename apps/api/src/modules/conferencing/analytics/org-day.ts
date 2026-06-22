/**
 * Org-timezone day bucketing (feature 018, research R7, FR-006).
 *
 * Day buckets use the ORGANIZATION timezone (IANA, e.g. Asia/Kolkata) so "this week"/"today"
 * mean the org's calendar. A UTC instant is converted to the org-tz local calendar day once, at
 * refresh time, and stored as a DATE (`bucketDate`). Range filters are interpreted as local days
 * and matched against `bucketDate` (a half-open day range), so a DST-crossing range buckets every
 * local day exactly once. Pure functions — no Prisma, no clock side effects beyond the input.
 */

/**
 * The org-tz local calendar day (YYYY-MM-DD) for a UTC instant. Uses Intl with the IANA zone;
 * an invalid/unknown zone falls back to UTC (boundary-validation rule — never throw).
 */
export function localDayKey(instant: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y !== undefined && m !== undefined && d !== undefined) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    /* fall through to UTC */
  }
  return instant.toISOString().slice(0, 10);
}

/**
 * A `Date` pinned to UTC midnight of a YYYY-MM-DD day-key, suitable for a Prisma `@db.Date`
 * column (Postgres stores the calendar day; the time/zone is irrelevant for a DATE).
 */
export function dayKeyToDate(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`);
}

/** The YYYY-MM-DD key of a stored `@db.Date` value (reads back the calendar day in UTC). */
export function dateToDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The inclusive list of day-keys between two day-keys (from <= to). */
export function dayKeysInRange(from: string, to: string): string[] {
  const out: string[] = [];
  const start = dayKeyToDate(from);
  const end = dayKeyToDate(to);
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Today's org-tz day-key minus N days (for the last7/last30/last90 presets). */
export function presetRange(
  preset: 'last7' | 'last30' | 'last90',
  now: Date,
  timezone: string,
): { from: string; to: string } {
  const to = localDayKey(now, timezone);
  const days = preset === 'last7' ? 6 : preset === 'last30' ? 29 : 89;
  const fromInstant = new Date(now.getTime() - days * 86_400_000);
  const from = localDayKey(fromInstant, timezone);
  return { from, to };
}
