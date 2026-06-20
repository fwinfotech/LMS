import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { DeliveryAttemptRepositoryPort } from '../domain/ports';
import { DELIVERY_ATTEMPT_REPOSITORY } from '../notifications.tokens';
import { SendOnChannel } from './send-on-channel.use-case';

const db = () => getClient('primary');

/**
 * 033 — RunSendTick. The worker's contact-channel send loop: claim queued email/push DeliveryAttempts
 * (FOR UPDATE SKIP LOCKED via the repo) and run each through SendOnChannel. The render variables + type
 * are reconstructed from the sibling in-app `notification` row (same sourceEventId), which always exists
 * because the in-app channel is committed first (INV-2); if it is absent (e.g. in_app muted), the attempt
 * falls back to the category/type stored on the attempt with empty vars.
 */
@Injectable()
export class RunSendTick {
  constructor(
    @Inject(DELIVERY_ATTEMPT_REPOSITORY) private readonly attempts: DeliveryAttemptRepositoryPort,
    private readonly sender: SendOnChannel,
  ) {}

  async tick(max = 50): Promise<{ processed: number }> {
    const claimed = await this.attempts.claimQueued(max);
    let processed = 0;
    for (const attempt of claimed) {
      const notificationId = await this.attempts.findInAppNotificationId(
        attempt.tenantId,
        attempt.sourceEventId,
      );
      const sibling =
        notificationId !== null
          ? await db().notification.findFirst({
              where: { id: notificationId },
              select: { type: true, data: true },
            })
          : null;
      const vars =
        sibling !== null && typeof sibling.data === 'object' && sibling.data !== null
          ? (sibling.data as Record<string, unknown>)
          : {};
      const type = sibling?.type ?? `${attempt.category}.notification`;
      await this.sender.send(attempt, vars, type);
      processed += 1;
    }
    return { processed };
  }
}
