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
