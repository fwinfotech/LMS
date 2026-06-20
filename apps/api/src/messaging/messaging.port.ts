/**
 * Feature 025 — MessagingPort (the SMS/WhatsApp analogue of EmailPort). Delivery is
 * fire-and-forget; failures never block the underlying record. NO live sends happen in
 * this feature (standing decision parity with email): the dev adapter captures in memory
 * and the provider adapter is an env-wired warn stub that transmits nothing.
 *
 * The body is ALREADY rendered (a kind/state/locale-resolved notification body) — SMS and
 * WhatsApp are body-only (no subject), mirroring EmailPort.sendRendered.
 */

/** The messaging channels this port can deliver to (a subset of NotificationChannel). */
export type MessagingChannel = 'SMS' | 'WHATSAPP';

/** An already-rendered SMS/WhatsApp message captured by the dev outbox. */
export interface MessagingMessage {
  readonly channel: MessagingChannel;
  /** The raw E.164 destination — used only to route; metadata-only in logs (never the body). */
  readonly to: string;
  readonly body: string;
  readonly locale: string;
  readonly sentAt: string;
}

export interface RenderedMessage {
  readonly body: string;
  readonly locale: string;
}

export interface MessagingPort {
  /** Send an already-rendered body to an E.164 destination on a messaging channel. */
  sendRendered(
    channel: MessagingChannel,
    to: string,
    rendered: RenderedMessage,
  ): Promise<void>;
}

export const MESSAGING_PORT = Symbol('MESSAGING_PORT');
