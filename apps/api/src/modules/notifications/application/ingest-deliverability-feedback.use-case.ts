import { Inject, Injectable } from '@nestjs/common';

import type { ContactChannel } from '../domain/channel';
import { isContactChannel } from '../domain/channel';
import type { DeliveryAttemptRepositoryPort, SuppressionRepositoryPort } from '../domain/ports';
import { DELIVERY_ATTEMPT_REPOSITORY, SUPPRESSION_REPOSITORY } from '../notifications.tokens';

export interface DeliverabilityFeedback {
  readonly tenantId: string;
  readonly providerEventId: string;
  readonly type: 'bounce' | 'complaint';
  readonly channel: string;
  readonly address: string;
  readonly providerMessageId?: string;
}

/**
 * 033 — IngestDeliverabilityFeedback (FR-007, INV-5). A hard bounce / complaint adds the address to the
 * suppression list (so no future send reaches it) and advances the correlated DeliveryAttempt — looked up
 * by providerMessageId — to `failed`. Idempotency on `providerEventId` is enforced by the public callback
 * adapter (inbound_webhook_event dedup), so this use case is a pure state-applier.
 */
@Injectable()
export class IngestDeliverabilityFeedback {
  constructor(
    @Inject(SUPPRESSION_REPOSITORY) private readonly suppression: SuppressionRepositoryPort,
    @Inject(DELIVERY_ATTEMPT_REPOSITORY) private readonly attempts: DeliveryAttemptRepositoryPort,
  ) {}

  async ingest(feedback: DeliverabilityFeedback): Promise<void> {
    if (!isContactChannel(feedback.channel)) return; // only email/push are suppressible
    const channel = feedback.channel as ContactChannel;
    const reason = feedback.type === 'complaint' ? 'complaint' : 'hard_bounce';

    await this.suppression.upsert(feedback.tenantId, channel, feedback.address, reason);

    if (feedback.providerMessageId !== undefined) {
      const attempt = await this.attempts.findByProviderMessageId(
        feedback.tenantId,
        feedback.providerMessageId,
      );
      if (attempt !== null) {
        await this.attempts.update(attempt.id, { status: 'failed', reason });
      }
    }
  }
}
