import type { NotificationChannel, NotificationKind } from '@repo/database';

/**
 * T013 — the PURE deterministic dedupe-key builder (R4/R5). The key IS the
 * exactly-once primitive: it is stored UNIQUE on NotificationLog so a re-fired
 * tick / restart / duplicate event / retried webhook never double-sends. No I/O —
 * unit-testable.
 *
 * Shape: `{organizationId}:{channel}:{kind}:{sourceRef}:{recipientRef}[:{offsetMinutes}]`
 * (offset only for reminders). The `sourceRef` carries the logical source identity
 * (occurrence/recording/certificate/billing-event); for someone-waiting it carries
 * a coalescing-window bucket so all arrivals in one window share one key (R5).
 *
 * Feature 025 (LOAD-BEARING) — `channel` is part of the key so a notification that
 * fans to EMAIL + SMS + WHATSAPP yields a DISTINCT row per channel (the second leg no
 * longer collides with the first and gets wrongly DEDUPED). The exactly-once guarantee
 * is now per (channel, logical-notification): a duplicate SMS still dedupes against its
 * own SMS row, but never against the EMAIL row.
 */
export interface DedupeKeyInput {
  readonly organizationId: string;
  /** The delivery channel — EMAIL / SMS / WHATSAPP / … (feature 025: distinguishes legs). */
  readonly channel: NotificationChannel;
  readonly kind: NotificationKind;
  /** The logical source identity (e.g. "occurrence:<id>", "recording:<id>", a bucket). */
  readonly sourceRef: string;
  /** The PII-minimized per-recipient component (sha256-truncated recipient ref). */
  readonly recipientRef: string;
  /** Only set for reminders (so two lead-times for one occurrence are distinct). */
  readonly offsetMinutes?: number | undefined;
}

/** Build the deterministic dedupe key for one logical notification per recipient per channel. */
export function buildDedupeKey(input: DedupeKeyInput): string {
  const base = `${input.organizationId}:${input.channel}:${input.kind}:${input.sourceRef}:${input.recipientRef}`;
  return input.offsetMinutes === undefined
    ? base
    : `${base}:${input.offsetMinutes}`;
}

/**
 * The someone-waiting coalescing sourceRef (R5): all arrivals for one meeting in
 * the same `windowSec` bucket collapse to one host alert. `arrivedAtMs` is the
 * arrival instant in epoch ms; `windowSec` is WAITING_COALESCE_WINDOW_SEC.
 */
export function waitingCoalesceSourceRef(
  meetingId: string,
  arrivedAtMs: number,
  windowSec: number,
): string {
  const bucket = Math.floor(arrivedAtMs / 1000 / windowSec);
  return `meeting:${meetingId}:bucket:${bucket}`;
}
