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

  async dispatch(envelope: EventEnvelope): Promise<void> {
    const handler = this.handlers.get(envelope.eventType);
    if (!handler) {
      throw new Error(`No subscriber registered for event "${envelope.eventType}"`);
    }
    await handler(envelope);
  }
}
