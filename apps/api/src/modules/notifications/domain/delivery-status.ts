/**
 * 033 — DeliveryStatus value object. The per-channel delivery status machine:
 *   queued → sent → delivered | failed
 *   queued → suppressed   (no_consent / suppressed_address — nothing ever leaves the system)
 * Plus an operational retry: a transient send failure that has retries left stays `queued` for the next
 * claim; only an exhausted/permanent failure lands `failed`.
 */

export const DELIVERY_STATUSES = ['queued', 'sent', 'delivered', 'failed', 'suppressed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

const STATUS_SET: ReadonlySet<string> = new Set(DELIVERY_STATUSES);
export const isDeliveryStatus = (value: string): value is DeliveryStatus => STATUS_SET.has(value);

const LEGAL_TRANSITIONS: Readonly<Record<DeliveryStatus, ReadonlyArray<DeliveryStatus>>> = {
  queued: ['queued', 'sent', 'suppressed', 'failed'],
  sent: ['delivered', 'failed'],
  delivered: [],
  failed: [],
  suppressed: [],
};

/** Whether `from → to` is a legal status transition (terminal states never advance). */
export const canTransition = (from: DeliveryStatus, to: DeliveryStatus): boolean =>
  LEGAL_TRANSITIONS[from].includes(to);

/** Suppression reasons recorded on a `suppressed`/`failed` attempt; never delivered. */
export type DeliveryReason =
  | 'no_consent'
  | 'suppressed_address'
  | 'hard_bounce'
  | 'complaint'
  | 'provider_error'
  | 'no_address'
  | 'master_switch_off'
  | 'muted';
