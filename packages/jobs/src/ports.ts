import type { EventEnvelope } from './envelope';

/** Single-owner subscriber for an event type (Art. XIV). */
export type EventHandler = (envelope: EventEnvelope) => Promise<void>;

export interface EventBusPort {
  /** Register the single owner for an event type. Throws if one is already registered. */
  register(eventType: string, handler: EventHandler): void;
  dispatch(envelope: EventEnvelope): Promise<void>;
}

export interface JobOptions {
  readonly delayMs?: number;
  readonly attempts?: number;
}

export interface JobQueuePort {
  enqueue<T>(queue: string, name: string, data: T, opts?: JobOptions): Promise<void>;
}

export interface RunOnceResult {
  readonly ran: boolean;
}
