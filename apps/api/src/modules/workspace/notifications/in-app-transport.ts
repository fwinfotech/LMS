import type { ChannelTransport, DeliveryOutcome, DeliveryRequest } from '@repo/notifications';
import type { Pool, Queryable } from '@repo/novaflow-database';

import type { PgNotificationRepository } from './notification.repository';

/**
 * 051 in_app transport (T020) behind the ChannelTransport port. The inbox-side effect of delivery:
 * it marks the notification node `sent` (visible) idempotently. The delivery key is enforced upstream
 * by the worker via `notification_deliveries` (one effect per notification per channel, INV-051-B), so
 * this transport just flips status — a second call is a harmless idempotent UPDATE.
 *
 * A deliver-now event needs this so it becomes visible/sent immediately; deferred/batched items become
 * visible when the worker fires them at their scheduled time.
 */
export class InAppTransport implements ChannelTransport {
  readonly channel = 'in_app' as const;

  constructor(
    private readonly repo: PgNotificationRepository,
    private readonly pool: Pool,
  ) {}

  async deliver(req: DeliveryRequest, exec?: Queryable): Promise<DeliveryOutcome> {
    const client = exec ?? this.pool;
    // For a digest, mark every combined item sent; otherwise just the single notification.
    const ids = req.items && req.items.length > 0 ? req.items.map((i) => i.notificationId) : [req.notificationId];
    for (const id of ids) {
      await this.repo.setStatus(req.workspaceId, req.recipientId, id, 'sent', client);
    }
    return { status: 'sent' };
  }
}
