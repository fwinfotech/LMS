# Contract: Domain-Event Envelope (v1)

Source: `packages/jobs/src/envelope.ts` · `ENVELOPE_VERSION = 1`. Frozen — later features bind to this
shape; bumping `envelopeVersion` is the explicit migration lever (Art. XIV).

## Shape

```ts
interface EventEnvelope<T = Record<string, unknown>> {
  envelopeVersion: number;   // = 1 (this version)
  eventType: string;         // DomainEvent.name
  aggregateType: string;     // e.g. "Course"
  aggregateId: string;       // aggregate's id
  tenantId?: string;         // present when tenant-scoped (Art. IV); omitted, not null, when absent
  correlationId?: string;    // request → outbox → job trace (Art. XIII); omitted when absent
  occurredAt: string;        // ISO-8601 UTC
  payload: T;                // event-specific body
}
```

## Construction

`toEnvelope(event: DomainEvent, { aggregateType, aggregateId, tenantId?, correlationId? })` maps a
`@repo/shared-kernel` `DomainEvent` to the envelope. Optional fields are **omitted** (spread-conditional)
rather than set to `null`/`undefined`, matching `exactOptionalPropertyTypes`.

## Persistence mapping (`outbox_event`)

| Envelope field | Column |
|---|---|
| `envelopeVersion` | `envelope_version` (default 1) |
| `eventType` | `event_type` |
| `aggregateType` | `aggregate_type` |
| `aggregateId` | `aggregate_id` |
| `tenantId?` | `tenant_id` (nullable) |
| `correlationId?` | `correlation_id` (nullable) |
| `occurredAt` | `occurred_at` |
| `payload` | `payload` (JSON) |

On read, `OutboxRepository.claimBatch` reconstructs the envelope, re-omitting `tenantId`/`correlationId`
when the column is `null`.

## Invariants
- `envelopeVersion` is stable at 1 for this slice; consumers must tolerate unknown future versions.
- `occurredAt` is always ISO-8601 UTC.
- Covered by `envelope.test.ts` (shape + version + optional-field omission).
