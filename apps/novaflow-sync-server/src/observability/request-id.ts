import { randomUUID } from 'node:crypto';

/** The inbound + outbound correlation header. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** Max accepted length of a caller-supplied correlation id (FR-008 — bound the log field). */
export const MAX_REQUEST_ID_LENGTH = 200;

/**
 * Sanitise a caller-supplied correlation id so it cannot forge or pollute a log line (FR-008):
 * strip control characters and anything outside a safe printable set, then length-bound it. Returns
 * `null` when nothing usable remains, so the caller mints a fresh id instead.
 */
export function sanitizeRequestId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Keep only safe correlation-id characters; this removes newlines/CR (log injection) and any
  // control or exotic characters. ASCII letters, digits, and a few separators are allowed.
  const cleaned = raw.replace(/[^A-Za-z0-9._:\-+/=]/g, '').slice(0, MAX_REQUEST_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Mint or reuse the request/correlation id (FR-002). A sanitised, length-bounded inbound header is
 * reused so traces correlate end to end; otherwise a fresh UUID is minted.
 */
export function resolveRequestId(headerValue: unknown): string {
  return sanitizeRequestId(headerValue) ?? randomUUID();
}
