import { Injectable, Logger } from '@nestjs/common';
import type { WebhookEventType } from '@repo/conferencing-domain';

/**
 * T013 — the in-process `IntegrationEventBus` fan-out seam (feature 019). The
 * thin domain-event → integration-side-effect seam the owning features feed
 * alongside their existing audit emit (the build-order CONSUME obligation). The
 * owning features are NOT re-implemented — they call `emit(...)` at the points
 * they already record audit; the bus dispatches to registered handlers (the
 * webhook enqueue service + the calendar reconciler).
 *
 * Synchronous in-process for tonight (no BullMQ — deferred per plan). The emit
 * is best-effort fan-out: a handler failure never blocks the domain action (the
 * delivery's own retry / the reconcile's own audit handle durability), so each
 * handler is invoked inside a try/catch and a failure is logged, not thrown.
 *
 * Pure of secrets/content: a `WebhookDomainEvent` carries ids/type/timestamp
 * only; a `MeetingLifecycleEvent` carries the org + meeting id + action only.
 */

/** A catalog webhook event fanned out to matching subscriptions (US2). */
export interface WebhookDomainEvent {
  readonly kind: 'webhook';
  readonly type: WebhookEventType;
  readonly organizationId: string;
  readonly occurredAt: Date;
  /** Ids-only references (no bodies/media/secrets). */
  readonly data: Readonly<Record<string, string>>;
}

/** A meeting lifecycle change the calendar reconciler consumes (US3). */
export interface MeetingLifecycleEvent {
  readonly kind: 'meeting-lifecycle';
  readonly action: 'created' | 'updated' | 'cancelled';
  readonly organizationId: string;
  readonly meetingId: string;
  readonly correlationId: string;
}

export type IntegrationDomainEvent = WebhookDomainEvent | MeetingLifecycleEvent;

export interface WebhookEventHandler {
  handleWebhookEvent(event: WebhookDomainEvent): Promise<void>;
}

export interface MeetingLifecycleHandler {
  handleMeetingLifecycle(event: MeetingLifecycleEvent): Promise<void>;
}

@Injectable()
export class IntegrationEventBus {
  private readonly logger = new Logger(IntegrationEventBus.name);
  private webhookHandler: WebhookEventHandler | null = null;
  private lifecycleHandler: MeetingLifecycleHandler | null = null;

  registerWebhookHandler(handler: WebhookEventHandler): void {
    this.webhookHandler = handler;
  }

  registerMeetingLifecycleHandler(handler: MeetingLifecycleHandler): void {
    this.lifecycleHandler = handler;
  }

  /**
   * Fan out a domain event to the matching registered handler. Best-effort: a
   * handler error is logged (never re-thrown) so a webhook/calendar failure never
   * blocks the domain action that emitted it.
   */
  async emit(event: IntegrationDomainEvent): Promise<void> {
    try {
      if (event.kind === 'webhook') {
        await this.webhookHandler?.handleWebhookEvent(event);
        return;
      }
      await this.lifecycleHandler?.handleMeetingLifecycle(event);
    } catch (error) {
      this.logger.warn(
        `Integration fan-out failed for ${event.kind} event: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
