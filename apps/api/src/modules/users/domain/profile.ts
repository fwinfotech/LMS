import { Locale, TimezoneId, ValidationFailedError } from '@repo/shared-kernel';

export interface NotificationPrefs {
  email: boolean;
  push: boolean;
  inApp: boolean;
}

export interface ProfileSnapshot {
  accountId: string;
  tenantId: string;
  displayName: string;
  avatarUrl: string | null;
  phone: string | null;
  /** Consent-gated PII (purpose: date_of_birth, 036). Calendar date — no timezone component. */
  dateOfBirth: Date | null;
  locale: string;
  timezone: string;
  notifications: NotificationPrefs;
}

const PHONE_RE = /^\+?[0-9 ()-]{6,20}$/;

export const assertDisplayName = (name: string): string => {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 100) {
    throw new ValidationFailedError('Display name must be 1–100 characters', [
      { field: 'displayName', message: 'length 1..100' },
    ]);
  }
  return trimmed;
};

/** `contact_details` is the consent-gated PII field (FR-003). Validated here, gated in the use case. */
export const assertPhone = (phone: string): string => {
  const trimmed = phone.trim();
  if (!PHONE_RE.test(trimmed)) {
    throw new ValidationFailedError('Invalid phone number', [
      { field: 'phone', message: 'expected 6–20 digits, optional + and separators' },
    ]);
  }
  return trimmed;
};

export const assertAvatarUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('scheme');
  } catch {
    throw new ValidationFailedError('Invalid avatar URL', [
      { field: 'avatarUrl', message: 'expected an http(s) URL' },
    ]);
  }
  return url;
};

export const assertLocale = (raw: string): string => Locale.create(raw).value;
export const assertTimezone = (raw: string): string => TimezoneId.create(raw).value;

const DOB_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE_YEARS = 120;

/**
 * Date of birth is consent-gated PII (purpose: date_of_birth, 036). Parsed as a calendar date at UTC
 * midnight (Art. XV — no timezone drift on a birthdate). Rejects malformed, future, and implausibly old
 * dates at the boundary; the consent gate itself is enforced in the use case.
 */
export const assertDateOfBirth = (raw: string, now: Date): Date => {
  if (!DOB_RE.test(raw.trim())) {
    throw new ValidationFailedError('Date of birth must be an ISO calendar date (YYYY-MM-DD)', [
      { field: 'dateOfBirth', message: 'expected YYYY-MM-DD' },
    ]);
  }
  const dob = new Date(`${raw.trim()}T00:00:00.000Z`);
  if (Number.isNaN(dob.getTime())) {
    throw new ValidationFailedError('Invalid date of birth', [
      { field: 'dateOfBirth', message: 'not a real date' },
    ]);
  }
  if (dob.getTime() > now.getTime()) {
    throw new ValidationFailedError('Date of birth cannot be in the future', [
      { field: 'dateOfBirth', message: 'future date' },
    ]);
  }
  const earliest = new Date(
    Date.UTC(now.getUTCFullYear() - MAX_AGE_YEARS, now.getUTCMonth(), now.getUTCDate()),
  );
  if (dob.getTime() < earliest.getTime()) {
    throw new ValidationFailedError('Date of birth is implausibly old', [
      { field: 'dateOfBirth', message: `older than ${MAX_AGE_YEARS} years` },
    ]);
  }
  return dob;
};
