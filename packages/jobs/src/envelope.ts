import type { DomainEvent } from '@repo/shared-kernel';

/** Versioned event envelope — the frozen contract downstream consumers bind to (Art. XIV). */
export const ENVELOPE_VERSION = 1;

export interface EventEnvelope<T = Record<string, unknown>> {
  readonly envelopeVersion: number;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly tenantId?: string;
  readonly correlationId?: string;
  readonly occurredAt: string; // ISO-8601 UTC
  readonly payload: T;
}

export interface ToEnvelopeArgs {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly tenantId?: string;
  readonly correlationId?: string;
}

export const toEnvelope = (event: DomainEvent, args: ToEnvelopeArgs): EventEnvelope => ({
  envelopeVersion: ENVELOPE_VERSION,
  eventType: event.name,
  aggregateType: args.aggregateType,
  aggregateId: args.aggregateId,
  ...(args.tenantId !== undefined ? { tenantId: args.tenantId } : {}),
  ...(args.correlationId !== undefined ? { correlationId: args.correlationId } : {}),
  occurredAt: event.occurredAt.toISOString(),
  payload: event.payload,
});
