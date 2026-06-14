import { ValidationFailedError } from './errors';

const LOCALE_RE = /^[a-z]{2}(-[A-Z]{2})?$/;

/** A BCP-47-ish language tag, e.g. "en" or "en-IN" (Art. XV). */
export class Locale {
  private constructor(readonly value: string) {}

  static create(raw: string): Locale {
    if (!LOCALE_RE.test(raw)) {
      throw new ValidationFailedError(`Invalid locale "${raw}"`, [
        { field: 'locale', message: 'expected a language tag like "en" or "en-IN"' },
      ]);
    }
    return new Locale(raw);
  }

  get language(): string {
    return this.value.split('-')[0] ?? this.value;
  }
}

/** An IANA timezone id, e.g. "Asia/Kolkata" (Art. XV — store UTC, render in this zone). */
export class TimezoneId {
  private constructor(readonly value: string) {}

  static create(raw: string): TimezoneId {
    try {
      // Throws RangeError for an invalid IANA zone.
      new Intl.DateTimeFormat('en', { timeZone: raw });
    } catch {
      throw new ValidationFailedError(`Invalid timezone "${raw}"`, [
        { field: 'timezone', message: 'expected an IANA timezone like "Asia/Kolkata"' },
      ]);
    }
    return new TimezoneId(raw);
  }
}
