import { z } from 'zod';

/**
 * Feature 019 — the single source of truth the API AND the admin SPA both import
 * (Article XX / contracts/webhooks.md + contracts/inbound.md). The API consumes
 * the catalog membership predicate + the inbound Zod schema; the SPA imports the
 * catalog + the payload type only (no `any`, `verbatimModuleSyntax`-friendly).
 *
 * The webhook EVENT CATALOG is platform-level constant code here — NOT a table.
 * A subscription may register only catalog members (default-deny on unknown).
 */

/**
 * The closed catalog of subscribable trust-relevant event types (R1). A
 * subscription whose requested types are all catalog members is accepted; any
 * unknown type is rejected at registration (`400 UNKNOWN_EVENT_TYPE`,
 * default-deny). Fanned out from the lifecycle the owning features already emit
 * (002 meetings, 004 sessions, 008 recordings, 012 consent).
 */
export const WEBHOOK_EVENT_TYPES = [
  'meeting.created',
  'meeting.updated',
  'meeting.cancelled',
  'session.started',
  'session.ended',
  'recording.ready',
  'consent.accepted',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/** The catalog-membership check used at subscription time (default-deny on unknown). */
export function isWebhookEventType(value: string): value is WebhookEventType {
  return (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * The canonical minimum-metadata webhook payload (R1/FR-014). Carries ONLY
 * ids/type/timestamp — never a message body, file content, recording media URL,
 * secret, or token. The HMAC signature is computed over this object's canonical
 * bytes (the data-minimization contract lives here).
 */
export interface WebhookPayload {
  /** The delivery/event id (also the idempotency key the receiver de-dups on). */
  readonly id: string;
  readonly type: WebhookEventType;
  /** ISO-8601 instant the source event occurred. */
  readonly occurredAt: string;
  readonly organizationId: string;
  /** Ids-only references the owning feature produced (no bodies/media/secrets). */
  readonly data: Readonly<Record<string, string>>;
}

/**
 * The inbound calendar callback payload (R9). Authenticated by a verifiable
 * sender signature FIRST, then Zod-parsed BEFORE any business logic (Article
 * XVII). `.strict()` rejects an extra field; an unknown changeType is rejected.
 */
export const inboundCalendarEventSchema = z
  .object({
    externalEventId: z.string().min(1),
    changeType: z.enum(['updated', 'cancelled']),
    externalCalendarId: z.string().min(1),
    occurredAt: z.string().min(1),
  })
  .strict();

export type InboundCalendarEvent = z.infer<typeof inboundCalendarEventSchema>;
