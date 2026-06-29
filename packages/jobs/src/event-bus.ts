import type { EventEnvelope } from './envelope';
import type { EventBusPort, EventHandler } from './ports';

/** In-process event bus with single-owner registration (Art. XIV). */
export class InMemoryEventBus implements EventBusPort {
  private readonly handlers = new Map<string, EventHandler>();

  register(eventType: string, handler: EventHandler): void {
    if (this.handlers.has(eventType)) {
      throw new Error(
        `Event "${eventType}" already has a registered owner (single-owner rule, Art. XIV)`,
      );
    }
    this.handlers.set(eventType, handler);
  }

  /**
   * The event types this bus owns. The outbox relay passes these to `claimBatch` so it only ever claims
   * rows it can actually deliver — a relay must never claim (and then silently drop) another relay's events
   * (review C3). Keeping it derived from the registrations means the owned-set can never drift from them.
   */
  eventTypes(): string[] {
    return [...this.handlers.keys()];
  }

  async dispatch(envelope: EventEnvelope): Promise<void> {
    const handler = this.handlers.get(envelope.eventType);
    if (!handler) {
      throw new Error(`No subscriber registered for event "${envelope.eventType}"`);
    }
    await handler(envelope);
  }
}
