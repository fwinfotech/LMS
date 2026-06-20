import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import type { ReplayResendPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Replay/re-send by resetting the dead source row back onto the EXISTING dispatch/drain paths (053,
 * Art. VII/XIV — no new queue). The reset is tenant-scoped and guarded on `status='dead'` so it is a
 * no-op for a non-dead/cross-tenant row.
 *
 * Replay: reset the dead `OutboxEvent` to `pending`/due-now; `OutboxDispatcher.tick` redelivers it to its
 * single-owner subscriber, which dedups via `runOnce`/`ProcessedMessage` → effectively-once (FR-003).
 * `attempts` is deliberately reset to 0 so a transient failure gets a fresh retry budget; the original
 * `lastError` is cleared on re-arm.
 *
 * Re-send: reset the dead `WebhookDelivery` to `pending` with `nextAttemptAt = now + offsetMs`, preserving
 * `payload` + `signature` verbatim (they are never written here); `IntegrationsService.deliverDue` drains
 * it, paced per destination by the offset (FR-006/007).
 */
@Injectable()
export class PrismaReplayResendAdapter implements ReplayResendPort {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async resetDeadEvent(tenantId: string, id: string): Promise<boolean> {
    const res = await db().outboxEvent.updateMany({
      where: { id, tenantId, status: 'dead' },
      data: { status: 'pending', attempts: 0, availableAt: this.clock.now(), lastError: null },
    });
    return res.count > 0;
  }

  async resetDeadDelivery(tenantId: string, id: string, offsetMs: number): Promise<boolean> {
    const nextAttemptAt = new Date(this.clock.now().getTime() + Math.max(0, offsetMs));
    // payload + signature are intentionally NOT in `data` — they ride untouched (SC-003).
    const res = await db().webhookDelivery.updateMany({
      where: { id, tenantId, status: 'dead' },
      data: { status: 'pending', attempts: 0, nextAttemptAt, lastError: null },
    });
    return res.count > 0;
  }
}
