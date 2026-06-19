# Contract: Job Queue + Payload Conventions

Source: `packages/jobs/src/queue.ts` (`BullJobQueue`, `createWorker`) and `ports.ts` (`JobQueuePort`,
`JobOptions`). BullMQ on the single shared Redis (Art. VII/VIII).

## Port

```ts
interface JobOptions { delayMs?: number; attempts?: number; }

interface JobQueuePort {
  enqueue<T>(queue: string, name: string, data: T, opts?: JobOptions): Promise<void>;
}
```

## Queue conventions
- **Namespace prefix:** all keys are prefixed `lumen:q` (BullMQ `prefix`), keeping queues isolated on the
  shared Redis.
- **Named queues:** queues are created lazily by name and cached per `BullJobQueue` instance.
- **Defaults per job:** `attempts = DEFAULT_BACKOFF.maxAttempts` (5), `backoff = exponential @
  baseDelayMs` (1000 ms), `removeOnComplete = true`, `removeOnFail = false`.
- **Delay:** `opts.delayMs` schedules a delayed job; `opts.attempts` overrides the retry budget.
- **Connection:** derived from a Redis URL (`BullJobQueue.fromUrl`) reusing the single shared provider;
  `maxRetriesPerRequest: null` (required by BullMQ workers). BullMQ owns the ioredis connection.

## Payload shape
- Each queue defines its own `data: T` payload. Per the constitution (Art. XVIII), feature-owned queues
  should validate external/inbound payloads with Zod; this slice fixes only the transport conventions,
  not feature schemas. **(inferred: no concrete feature queue payload schemas exist yet in this slice.)**
- Carry `tenantId` + `correlationId` in the payload so handlers stay tenant-scoped and traceable
  (Art. IV/XIII), mirroring the event envelope.

## Worker
`createWorker<T>(name, redisUrl, processor)` binds a BullMQ `Worker` to the namespaced queue on the shared
Redis; the processor receives `job.data`.

## Status
- BullMQ enqueue/round-trip + DLQ routing are **CI-only** (require the Redis service); the outbox relay
  path needs only Postgres and is verified locally.
