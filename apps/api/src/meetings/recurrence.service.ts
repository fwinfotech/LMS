import { HttpStatus, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import rrulePkg from 'rrule';
import type { Frequency, RRule as RRuleType, Weekday } from 'rrule';
import { AppException } from '../common/app.exception.js';

// `rrule` ships a CJS UMD bundle whose named *value* exports Node's ESM lexer
// cannot statically detect under NodeNext; default-import the module object
// (esModuleInterop) for values and `import type` for the (erased) types.
const { RRule } = rrulePkg;

/**
 * T036 — recurrence expansion (R1/R2). RFC 5545 RRULE via `rrule`, expanded
 * against the stored IANA timezone into per-occurrence UTC instants with
 * DST-correct wall-clock preservation via `luxon`:
 *
 * - rrule enumerates the sequence of *civil* date-times (the wall-clock the
 *   recurrence repeats at), computed in a floating/UTC-naive frame so it never
 *   drifts with DST;
 * - each civil date-time is then re-interpreted in the real zone via luxon, so
 *   "16:00 local weekly" stays 16:00 local across a DST transition while the
 *   absolute UTC instant shifts by the offset change (R2);
 * - spring-forward gap → the next valid instant; fall-back overlap → the
 *   earlier offset.
 */

export interface RecurrenceSpec {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  byWeekday: number[];
  count: number | null;
  until: Date | null; // UTC instant of the last allowed start
}

export interface ExpandedOccurrence {
  /** Absolute UTC instant the occurrence starts. */
  startsAt: Date;
  /** The civil (wall-clock) anchor as a UTC-naive Date — the RECURRENCE-ID. */
  originalStartsAt: Date;
  sequence: number;
}

const FREQ_MAP: Record<RecurrenceSpec['freq'], Frequency> = {
  DAILY: RRule.DAILY,
  WEEKLY: RRule.WEEKLY,
  MONTHLY: RRule.MONTHLY,
};

// rrule weekday order: MO=0 .. SU=6 (matches our byWeekday convention).
const WEEKDAYS: Weekday[] = [
  RRule.MO,
  RRule.TU,
  RRule.WE,
  RRule.TH,
  RRule.FR,
  RRule.SA,
  RRule.SU,
];

@Injectable()
export class RecurrenceService {
  /**
   * Parse a wall-clock string (`2026-06-16T16:00`) in `timezone` and return
   * its absolute UTC instant. Throws 400 INVALID_TIMEZONE / VALIDATION_FAILED
   * on bad inputs. Applies DST gap/overlap resolution.
   */
  wallClockToUtc(firstStartLocal: string, timezone: string): Date {
    const civil = this.parseCivil(firstStartLocal);
    return this.resolveZoned(civil, timezone);
  }

  /**
   * Build the canonical RFC 5545 RRULE string (for `.ics` reuse, R8) plus the
   * structured fields. `dtstart` is the floating civil anchor.
   */
  buildRruleString(spec: RecurrenceSpec, firstStartLocal: string): string {
    const civil = this.parseCivil(firstStartLocal);
    const options: ConstructorParameters<typeof RRule>[0] = {
      freq: FREQ_MAP[spec.freq],
      interval: spec.interval,
      dtstart: civilToUtcNaive(civil),
    };
    if (spec.byWeekday.length > 0) {
      options.byweekday = spec.byWeekday.map((d) => weekdayAt(d));
    }
    if (spec.count !== null) options.count = spec.count;
    if (spec.until !== null) {
      // until is a real UTC instant; rrule compares against the UTC-naive frame,
      // so convert the wall-clock-equivalent of `until` is unnecessary — we cap
      // by absolute instant after expansion instead. Keep RRULE string honest
      // by emitting UNTIL in UTC.
      options.until = spec.until;
    }
    return new RRule(options).toString();
  }

  /**
   * Expand a recurring meeting within [windowStart, windowEnd] (absolute UTC).
   * Returns ordered occurrences with DST-correct UTC instants. Rejects a
   * zero-occurrence rule (RECURRENCE_EMPTY) when nothing falls in an unbounded
   * window from the first start.
   */
  expand(
    spec: RecurrenceSpec,
    firstStartLocal: string,
    timezone: string,
    windowStart: Date,
    windowEnd: Date,
    options: { startSequenceAt?: number } = {},
  ): ExpandedOccurrence[] {
    const civilStart = this.parseCivil(firstStartLocal);
    const rruleOptions: ConstructorParameters<typeof RRule>[0] = {
      freq: FREQ_MAP[spec.freq],
      interval: spec.interval,
      dtstart: civilToUtcNaive(civilStart),
    };
    if (spec.byWeekday.length > 0) {
      rruleOptions.byweekday = spec.byWeekday.map((d) => weekdayAt(d));
    }
    if (spec.count !== null) rruleOptions.count = spec.count;

    let rule: RRuleType;
    try {
      rule = new RRule(rruleOptions);
    } catch {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'INVALID_RECURRENCE_RULE',
        'The recurrence rule is malformed',
      );
    }

    // Enumerate civil date-times (UTC-naive). When count is set we must take
    // all of them (count caps the SERIES, not the window) then map+filter by
    // the absolute window; otherwise enumerate generously and cap by window.
    const horizonNaive = absoluteToCivilNaiveCeiling(windowEnd, timezone);
    const civilList: Date[] =
      spec.count !== null
        ? rule.all()
        : rule.between(
            absoluteToCivilNaiveFloor(windowStart, timezone),
            horizonNaive,
            true,
          );

    const seqOffset = options.startSequenceAt ?? 0;
    const out: ExpandedOccurrence[] = [];
    let seq = seqOffset;
    for (const naive of civilList) {
      const civil = utcNaiveToCivil(naive);
      const startsAt = this.resolveZoned(civil, timezone);
      // Absolute-window filter (handles count-bounded rules + until cap).
      if (startsAt < windowStart || startsAt > windowEnd) {
        // Still advance sequence only for in-window items so sequence is dense
        // within a materialization pass; out-of-window items are simply skipped.
        continue;
      }
      if (spec.until !== null && startsAt > spec.until) continue;
      out.push({
        startsAt,
        originalStartsAt: naive,
        sequence: seq,
      });
      seq += 1;
    }

    if (out.length === 0 && seqOffset === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'RECURRENCE_EMPTY',
        'The recurrence rule yields no occurrences',
      );
    }
    return out;
  }

  /** Parse `YYYY-MM-DDTHH:mm[:ss]` into civil components. */
  private parseCivil(value: string): CivilParts {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
      value,
    );
    if (m === null) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'firstStartLocal must be a wall-clock date-time (YYYY-MM-DDTHH:mm)',
      );
    }
    return {
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: Number(m[4]),
      minute: Number(m[5]),
      second: m[6] !== undefined ? Number(m[6]) : 0,
    };
  }

  /**
   * Re-interpret civil parts in a real zone → absolute UTC, resolving DST:
   * spring-forward gap → next valid instant; fall-back overlap → earlier
   * offset (luxon's default for ambiguous times).
   */
  private resolveZoned(civil: CivilParts, timezone: string): Date {
    let dt = DateTime.fromObject(
      {
        year: civil.year,
        month: civil.month,
        day: civil.day,
        hour: civil.hour,
        minute: civil.minute,
        second: civil.second,
      },
      { zone: timezone },
    );
    if (!dt.isValid) {
      // Most commonly an invalid timezone id.
      if (dt.invalidReason === 'unsupported zone') {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'INVALID_TIMEZONE',
          `Not a valid IANA timezone: ${timezone}`,
        );
      }
      // A spring-forward non-existent wall time: advance to the next valid one.
      dt = DateTime.fromObject(
        {
          year: civil.year,
          month: civil.month,
          day: civil.day,
          hour: civil.hour,
          minute: civil.minute,
          second: civil.second,
        },
        { zone: timezone },
      ).plus({ hours: 1 });
      if (!dt.isValid) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Could not resolve the local start time',
        );
      }
    }
    return dt.toUTC().toJSDate();
  }
}

interface CivilParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function weekdayAt(index: number): Weekday {
  const wd = WEEKDAYS[index];
  if (wd === undefined) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      'INVALID_RECURRENCE_RULE',
      `Invalid weekday index: ${index}`,
    );
  }
  return wd;
}

/** A civil date-time encoded as a UTC-naive Date (so rrule never DST-drifts). */
function civilToUtcNaive(civil: CivilParts): Date {
  return new Date(
    Date.UTC(
      civil.year,
      civil.month - 1,
      civil.day,
      civil.hour,
      civil.minute,
      civil.second,
    ),
  );
}

function utcNaiveToCivil(naive: Date): CivilParts {
  return {
    year: naive.getUTCFullYear(),
    month: naive.getUTCMonth() + 1,
    day: naive.getUTCDate(),
    hour: naive.getUTCHours(),
    minute: naive.getUTCMinutes(),
    second: naive.getUTCSeconds(),
  };
}

/**
 * Convert an absolute UTC instant to the UTC-naive frame representing the
 * wall-clock in `timezone` at that instant (floor — used as a generous lower
 * bound for rrule.between). One day of slack is applied so boundary
 * occurrences are never missed; the absolute-window filter trims precisely.
 */
function absoluteToCivilNaiveFloor(instant: Date, timezone: string): Date {
  const dt = DateTime.fromJSDate(instant, { zone: timezone }).minus({ days: 1 });
  return civilToUtcNaive({
    year: dt.year,
    month: dt.month,
    day: dt.day,
    hour: dt.hour,
    minute: dt.minute,
    second: dt.second,
  });
}

function absoluteToCivilNaiveCeiling(instant: Date, timezone: string): Date {
  const dt = DateTime.fromJSDate(instant, { zone: timezone }).plus({ days: 1 });
  return civilToUtcNaive({
    year: dt.year,
    month: dt.month,
    day: dt.day,
    hour: dt.hour,
    minute: dt.minute,
    second: dt.second,
  });
}
