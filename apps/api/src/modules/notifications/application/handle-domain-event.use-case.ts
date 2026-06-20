import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { CONTACT_CHANNELS } from '../domain/channel';
import type { MappedNotification } from '../domain/event-mapping';
import type {
  DeliveryAttemptRepositoryPort,
  InAppNotifierPort,
  RecipientProfileRepositoryPort,
  TemplateRendererPort,
} from '../domain/ports';
import { resolvePreference } from '../domain/preference-resolver';
import {
  DELIVERY_ATTEMPT_REPOSITORY,
  NOTIFIER_PORT_IN_APP,
  RECIPIENT_PROFILE_REPOSITORY,
  TEMPLATE_RENDERER,
} from '../notifications.tokens';
import { PreferenceLookup } from './preference-lookup';

/**
 * 033 — HandleDomainEvent (Art. III pure use case). Turns ONE mapped notification into delivery:
 *  1. resolve the recipient profile + master switches.
 *  2. render + commit the in-app notification FIRST (never blocked by a contact channel; INV-2).
 *  3. for each contact channel the recipient is eligible for (preference resolved), record a `queued`
 *     DeliveryAttempt — the worker's claim loop sends it asynchronously (SendOnChannel). The attempt's
 *     unique (tenant,recipient,sourceEventId,channel) makes this idempotent (INV-1).
 *
 * Reprocessing the same event re-runs this, but the in-app create is idempotency-keyed via the same
 * sourceEventId (an existing in_app attempt short-circuits the create) and the contact attempts are
 * upserts — so no duplicate notification, no duplicate enqueue.
 */
@Injectable()
export class HandleDomainEvent {
  constructor(
    @Inject(NOTIFIER_PORT_IN_APP) private readonly inApp: InAppNotifierPort,
    @Inject(DELIVERY_ATTEMPT_REPOSITORY) private readonly attempts: DeliveryAttemptRepositoryPort,
    @Inject(RECIPIENT_PROFILE_REPOSITORY)
    private readonly profiles: RecipientProfileRepositoryPort,
    @Inject(TEMPLATE_RENDERER) private readonly renderer: TemplateRendererPort,
    private readonly preferences: PreferenceLookup,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Process one mapped notification for one recipient. `sourceEventId` is the deterministic dedup key. */
  async handle(tenantId: string, sourceEventId: string, mapped: MappedNotification): Promise<void> {
    const profile = await this.profiles.find(tenantId, mapped.recipientId);
    if (profile === null) return; // unknown recipient — nothing to deliver

    const master = {
      notifyInApp: profile.notifyInApp,
      notifyEmail: profile.notifyEmail,
      notifyPush: profile.notifyPush,
    };

    // (1) In-app, committed first and never blocked. Required categories always create the in-app row;
    // an optional category respects the in_app master switch.
    const inAppOn = resolvePreference({
      category: mapped.category,
      channel: 'in_app',
      storedEnabled: undefined,
      master,
    });
    if (inAppOn) {
      // Idempotency: only create the in-app row if its dedup attempt did not already exist.
      const { record, created } = await this.attempts.ensure({
        id: this.ids.uuid(),
        tenantId,
        recipientId: mapped.recipientId,
        notificationId: null,
        sourceEventId,
        category: mapped.category,
        channel: 'in_app',
        status: 'queued',
      });
      if (created) {
        const rendered = await this.renderer.render({
          tenantId,
          category: mapped.category,
          channel: 'in_app',
          type: mapped.type,
          vars: mapped.vars,
          profile,
        });
        const { id } = await this.inApp.create({
          tenantId,
          recipientId: mapped.recipientId,
          type: mapped.type,
          title: rendered.title,
          body: rendered.body,
          data: { ...mapped.vars },
        });
        await this.attempts.update(record.id, { status: 'delivered', notificationId: id });
      }
    }

    // (2) Contact channels — record a `queued` attempt for the worker to send. Resolve the per-channel
    // optional opt-out (required categories ignore stored prefs). Suppression/consent are checked at SEND
    // time (SendOnChannel) so a later consent grant or de-suppression is honored without re-deriving here.
    const stored = await this.preferences.matrix(tenantId, mapped.recipientId);
    for (const channel of CONTACT_CHANNELS) {
      const on = resolvePreference({
        category: mapped.category,
        channel,
        storedEnabled: stored.get(`${mapped.category}:${channel}`),
        master,
      });
      if (!on) continue;
      await this.attempts.ensure({
        id: this.ids.uuid(),
        tenantId,
        recipientId: mapped.recipientId,
        notificationId: null,
        sourceEventId,
        category: mapped.category,
        channel,
        status: 'queued',
      });
    }
  }

  /** Convenience for the firing/announcement paths that already hold the mapped notification. */
  now(): Date {
    return this.clock.now();
  }
}
