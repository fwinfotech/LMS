import { Inject, Injectable } from '@nestjs/common';

import type { Channel, ContactChannel } from '../domain/channel';
import type { DeliveryReason } from '../domain/delivery-status';
import type {
  ConsentGatePort,
  DeliveryAttemptRecord,
  DeliveryAttemptRepositoryPort,
  NotifierPort,
  RecipientProfileRepositoryPort,
  SuppressionRepositoryPort,
  TemplateRendererPort,
} from '../domain/ports';
import {
  CONSENT_GATE,
  DELIVERY_ATTEMPT_REPOSITORY,
  MAX_DELIVERY_ATTEMPTS,
  NOTIFIER_PORT_EMAIL,
  NOTIFIER_PORT_PUSH,
  RECIPIENT_PROFILE_REPOSITORY,
  SUPPRESSION_REPOSITORY,
  TEMPLATE_RENDERER,
} from '../notifications.tokens';

/**
 * 033 — SendOnChannel (Art. III). Given a queued contact-channel DeliveryAttempt, runs the send pipeline:
 *   consent gate (INV-4) → suppression check (INV-5) → master switch / address presence → render → send.
 * Records the per-channel status machine: a consent-less or suppressed attempt is `suppressed` (nothing
 * leaves the system); a transient send error retries within the bounded count, then lands `failed` (DLQ).
 * In-app is never routed here — only email/push.
 */
@Injectable()
export class SendOnChannel {
  constructor(
    @Inject(DELIVERY_ATTEMPT_REPOSITORY) private readonly attempts: DeliveryAttemptRepositoryPort,
    @Inject(SUPPRESSION_REPOSITORY) private readonly suppression: SuppressionRepositoryPort,
    @Inject(CONSENT_GATE) private readonly consent: ConsentGatePort,
    @Inject(RECIPIENT_PROFILE_REPOSITORY)
    private readonly profiles: RecipientProfileRepositoryPort,
    @Inject(TEMPLATE_RENDERER) private readonly renderer: TemplateRendererPort,
    @Inject(NOTIFIER_PORT_EMAIL) private readonly emailNotifier: NotifierPort,
    @Inject(NOTIFIER_PORT_PUSH) private readonly pushNotifier: NotifierPort,
    @Inject(MAX_DELIVERY_ATTEMPTS) private readonly maxAttempts: number,
  ) {}

  private notifierFor(channel: ContactChannel): NotifierPort {
    return channel === 'email' ? this.emailNotifier : this.pushNotifier;
  }

  /** Render + variables for the attempt are derived from its category/type; vars stored on the attempt. */
  async send(
    attempt: DeliveryAttemptRecord,
    vars: Readonly<Record<string, unknown>>,
    type: string,
  ): Promise<void> {
    if (attempt.channel === 'in_app') return; // in-app never routes here
    const channel = attempt.channel as ContactChannel;

    const suppress = async (reason: DeliveryReason): Promise<void> => {
      await this.attempts.update(attempt.id, { status: 'suppressed', reason });
    };

    const profile = await this.profiles.find(attempt.tenantId, attempt.recipientId);
    if (profile === null) {
      await suppress('no_address');
      return;
    }

    // Address resolution (email = verified account email; push = device token, deferred to 032 → noop).
    const address =
      channel === 'email' ? (profile.emailVerified ? profile.email : null) : attempt.address;
    if (address === null || address === undefined || address === '') {
      // No deliverable address (e.g. push token not registered — 032 owns registration). Not a failure.
      await suppress('no_address');
      return;
    }

    // INV-4 consent gate.
    if (!(await this.consent.isContactGranted(attempt.tenantId, attempt.recipientId))) {
      await suppress('no_consent');
      return;
    }

    // INV-5 suppression list.
    if (await this.suppression.isSuppressed(attempt.tenantId, channel, address)) {
      await suppress('suppressed_address');
      return;
    }

    const rendered = await this.renderer.render({
      tenantId: attempt.tenantId,
      category: attempt.category,
      channel: channel as Channel,
      type,
      vars,
      profile,
    });

    const result = await this.notifierFor(channel).send({
      tenantId: attempt.tenantId,
      recipientId: attempt.recipientId,
      address,
      rendered,
    });

    if (result.outcome === 'sent') {
      await this.attempts.update(attempt.id, {
        status: 'sent',
        address,
        providerMessageId: result.providerMessageId ?? null,
        attempts: attempt.attempts + 1,
      });
      return;
    }
    if (result.outcome === 'noop') {
      // e.g. push with no active token — record a terminal suppressed(no_address), never a failure.
      await suppress('no_address');
      return;
    }
    // error
    const nextAttempts = attempt.attempts + 1;
    const exhausted = !result.transient || nextAttempts >= this.maxAttempts;
    await this.attempts.update(attempt.id, {
      status: exhausted ? 'failed' : 'queued',
      reason: exhausted ? 'provider_error' : null,
      attempts: nextAttempts,
      lastError: result.message.slice(0, 500),
    });
  }
}
