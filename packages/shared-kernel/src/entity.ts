/** Domain event base — important state changes emitted via the outbox (Art. XIV). */
export interface DomainEvent {
  readonly name: string;
  readonly occurredAt: Date;
  readonly tenantId?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Entity with identity + lifecycle (Art. IV). Equality is by id. */
export abstract class Entity<Id> {
  constructor(readonly id: Id) {}

  equals(other?: Entity<Id>): boolean {
    if (other === undefined || other === null) return false;
    if (!(other instanceof Entity)) return false;
    return this.id === other.id;
  }
}

/** Aggregate root accumulates domain events for the application layer to publish via the outbox. */
export abstract class AggregateRoot<Id> extends Entity<Id> {
  #events: DomainEvent[] = [];

  protected addEvent(event: DomainEvent): void {
    this.#events.push(event);
  }

  /** Drains and returns pending events (the use case publishes them transactionally). */
  pullEvents(): readonly DomainEvent[] {
    const drained = this.#events;
    this.#events = [];
    return drained;
  }
}
