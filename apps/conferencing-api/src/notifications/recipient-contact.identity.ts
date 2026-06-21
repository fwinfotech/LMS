import { createHash } from 'node:crypto';

/**
 * Feature 025 — the PURE, deterministic helpers for the per-recipient mobile contact.
 * Shared by the admin opt-in service, the delivery-path resolver, and tests so the
 * resolvedIdentityKey + the PII-minimized contactRef are stable everywhere.
 */

/** The E.164 regex (a leading `+`, a non-zero country digit, then 6–14 digits). */
export const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

/**
 * The stable subject identity key for the @@unique([organizationId, resolvedIdentityKey]):
 * `account:<id>` | `guest:<id>`. Exactly one of accountId / guestIdentityId must be set.
 */
export function resolvedIdentityKey(input: {
  readonly accountId?: string | null | undefined;
  readonly guestIdentityId?: string | null | undefined;
}): string {
  const account = input.accountId ?? null;
  const guest = input.guestIdentityId ?? null;
  if (account !== null && guest !== null) {
    throw new Error('a recipient contact targets exactly one subject (account XOR guest)');
  }
  if (account !== null) return `account:${account}`;
  if (guest !== null) return `guest:${guest}`;
  throw new Error('a recipient contact requires an account or a guest subject');
}

/**
 * Deterministic E.164 normalization: trim, strip spaces / dashes / parens, validate.
 * The result is stable (so the @@unique partner + the contactRef are stable). Returns
 * null for an empty input (an opt-out clearing the number); throws for an invalid number.
 */
export function normalizeE164(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const compact = trimmed.replace(/[\s()\-.]/g, '');
  if (!E164_PATTERN.test(compact)) {
    throw new Error('phone number must be E.164 (e.g. +919876543210)');
  }
  return compact;
}

/**
 * The PII-minimized handle for a phone number — `sha256(e164)` truncated. Used at the
 * log/audit/admin boundaries so the raw number is NEVER exposed in clear (FR-004). The
 * masked display form (last 4 digits) is computed separately for the admin list.
 */
export function contactRefOf(e164: string): string {
  return createHash('sha256').update(e164).digest('hex').slice(0, 32);
}

/** A masked display form for the admin list: keep the leading `+` country prefix + last 2. */
export function maskE164(e164: string | null): string | null {
  if (e164 === null) return null;
  if (e164.length <= 5) return '•••';
  const last2 = e164.slice(-2);
  return `${e164.slice(0, 3)}••••${last2}`;
}
