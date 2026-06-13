import type { DomainEvent } from './entity';

/** Cross-cutting framework-free ports feature use-cases depend on (Art. XII). */

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  /** Time-ordered unique id (e.g. UUID v7). */
  uuid(): string;
}

/** Redis-backed cache/coordination — never a source of truth (Art. VIII). */
export interface CachePort {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

/** Append-only audit write contract (Art. II/IX). 025 supplies the persistence adapter. */
export interface AuditRecord {
  readonly action: string;
  readonly actorId?: string;
  readonly tenantId?: string;
  readonly resource?: string;
  readonly resourceId?: string;
  readonly correlationId?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly occurredAt: Date;
}

export interface AuditRecordPort {
  record(record: AuditRecord): Promise<void>;
}

/** Per-request correlation/tenant/principal context (Art. XIII). */
export interface CorrelationContext {
  readonly correlationId: string;
  readonly tenantId?: string;
  readonly principalId?: string;
}

/** Transactional outbox publisher for domain events (Art. XIV); adapter lands in 003. */
export interface EventPublisherPort {
  publish(events: readonly DomainEvent[]): Promise<void>;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly resetAtMs: number;
}

export interface RateLimitPort {
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitDecision>;
}
