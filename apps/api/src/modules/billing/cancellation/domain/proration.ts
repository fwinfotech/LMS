/**
 * Whole-calendar-day proration of an unused paid period (042, FR-010). The single, stated, reproducible
 * rule:
 *
 *   refund = periodChargeCents × (unusedFullDays ÷ totalDaysInPeriod)
 *
 * Day counts are taken in the organization's timezone `tz`; the day of cancellation is counted as consumed
 * when `cancelDayConsumed` is true (the only configurable parameter). The result is rounded to the minor
 * unit (integer paise) and clamped to `[0, periodChargeCents]` — never negative, never over the period
 * charge. Pure and deterministic: no wall-clock, no floats retained.
 */
export interface ProrationInput {
  readonly periodChargeCents: number;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly cancelAt: Date;
  /** IANA timezone for the day-count, e.g. `Asia/Kolkata`. Defaults to UTC. */
  readonly tz?: string;
  /** When true (default), the cancel day is consumed (not refunded). */
  readonly cancelDayConsumed?: boolean;
}

/** The civil date (year-month-day) of an instant in a given IANA timezone. */
const civilDayNumber = (at: Date, tz: string): number => {
  // en-CA yields ISO `YYYY-MM-DD`; we convert to a day ordinal so subtraction gives whole-day counts.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const y = get('year');
  const m = get('month');
  const d = get('day');
  // Day ordinal via a UTC epoch of the civil date (timezone already applied above). Whole-day differences
  // are exact regardless of DST because we operate on calendar dates, not instants.
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
};

/** Compute the prorated refund in integer paise for the unused portion of a paid period (FR-010). */
export const proration = (input: ProrationInput): number => {
  const tz = input.tz ?? 'UTC';
  const cancelDayConsumed = input.cancelDayConsumed ?? true;
  const charge = input.periodChargeCents;
  if (!Number.isInteger(charge) || charge <= 0) return 0;

  const startDay = civilDayNumber(input.periodStart, tz);
  const endDay = civilDayNumber(input.periodEnd, tz);
  const cancelDay = civilDayNumber(input.cancelAt, tz);

  // Total whole calendar days in the period (start inclusive, end exclusive of the boundary day).
  const totalDays = endDay - startDay;
  if (totalDays <= 0) return 0;

  // Consumed days from the period start up to (and optionally including) the cancel day.
  const consumedDays = Math.max(0, cancelDay - startDay + (cancelDayConsumed ? 1 : 0));
  const unusedDays = Math.max(0, totalDays - consumedDays);
  if (unusedDays <= 0) return 0;
  if (unusedDays >= totalDays) return charge; // cancelled before/at the period start → full refund

  const refund = Math.round((charge * unusedDays) / totalDays);
  // Clamp to [0, charge] — never negative, never over the period charge (FR-010).
  return Math.min(charge, Math.max(0, refund));
};
