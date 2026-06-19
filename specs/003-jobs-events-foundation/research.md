# Research: Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation` · BOOTSTRAP (no spec.md)

Key setup decisions and rationale. Grounded in the built `@repo/jobs` + `apps/worker`; inferences from
code (not in the source prompt) are marked **(inferred)**.

## Decisions

- **Transactional outbox over dual-write.** State changes append an `outbox_event` row in the *same*
  Prisma transaction as the business write (`appendToOutbox(tx, ...)`), so the event is durable iff the
  state change committed (Art. XIV). A separate relay (the dispatcher) delivers it. Rejected: emitting
  to Redis/BullMQ directly from the use case — that risks lost events if the commit fails after publish.

- **`FOR UPDATE SKIP LOCKED` durable picker.** `OutboxRepository.claimBatch` selects pending rows with
  `available_at <= now()` ordered by `available_at`, locks them with SKIP LOCKED, flips them to
  `processing`, and returns them. This lets tens of worker loops claim disjoint batches with zero
  double-claim and no global lock (Art. VII). Raw SQL is used for the lock clause (Art. IX) since Prisma
  query-builder cannot express SKIP LOCKED.

- **Schema models owned by `@repo/database` (002), not `@repo/jobs`.** `OutboxEvent`, `ProcessedMessage`
  and `SchedulerRun` live in the single `schema.prisma` so there is one migration source and one
  test-harness TRUNCATE list. `@repo/jobs` only consumes the generated client. This avoids cross-package
  schema drift.

- **Effectively-once via an inbox dedup row, not Redis SETNX.** `runOnce(messageId, handler, fn)` inserts
  a `(message_id, handler)` row (unique-constrained) and runs `fn` in the same transaction. A duplicate
  hits the unique violation (Prisma P2002) and short-circuits with `ran:false`; if `fn` throws, the dedup
  insert rolls back so the message is retried. Postgres is the source of truth (Art. VIII); the dedup is
  transactional with the side effect, so there is no window where the row commits but the effect doesn't.

- **Retry/backoff + DLQ in the relay, default 5 attempts.** `markFailed` increments `attempts`,
  reschedules via `available_at = now + backoffDelayMs(attempt)` while `shouldRetry`, then routes to the
  DLQ (`status='dead'`, `last_error` retained) at exhaustion. `backoffDelayMs` is pure and deterministic
  (exponential, capped at `maxDelayMs`, optional jitter seed) so the policy is unit-testable without a clock.

- **Single-owner in-process event bus.** `InMemoryEventBus.register` throws if an event type already has
  an owner, enforcing the one-subscriber-owns-each-event rule (Art. XIV) at registration time rather than
  by convention. The worker relay dispatches each outbox row's envelope to the registered owner.

- **Frozen versioned envelope.** `EventEnvelope` carries `envelopeVersion` (1), `eventType`,
  `aggregateType`/`aggregateId`, optional `tenantId` + `correlationId`, ISO-8601 `occurredAt`, and the
  payload. `toEnvelope` maps a `@repo/shared-kernel` `DomainEvent` to it. Later features bind to this
  shape; bumping the version is the explicit migration lever. `tenantId` keeps downstream consumers
  tenant-scoped (Art. IV); `correlationId` propagates the request trace (Art. XIII).

- **BullMQ on the single shared Redis; failed-state = DLQ.** `BullJobQueue` namespaces keys (`lumen:q`),
  sets `removeOnComplete:true` and `removeOnFail:false` (failed jobs are retained as the DLQ and never
  auto-purged), and applies exponential backoff + max-attempts. Redis is coordination/cache only, never
  the source of truth (Art. VIII). BullMQ owns its ioredis connection (`maxRetriesPerRequest:null`,
  required for workers).

- **Mode-selected worker process units (§23).** One `apps/worker` image, `WORKER_MODE` selects
  worker | scheduler | webhook-consumer | search-indexer | analytics-ingestion. Only `worker` (the
  outbox relay) is live this slice; the other modes log "wired by the owning feature" until a later
  feature claims them. Graceful shutdown drains and disconnects on SIGTERM/SIGINT.

- **Scheduler/missed-tick as pure helpers; leader election deferred.** `isTickMissed` and `nextTick` are
  pure, clock-injected functions (testable without timers); `scheduler_run` records `(job_name,
  scheduled_for, picked_at, leader_id)` for detection. **(inferred)** Redis leader election and
  `@nestjs/schedule` cron wiring are not yet realized in code — they land with the first feature that
  schedules ticks, to avoid shipping untested, unconsumed infrastructure.

- **Worker runs via `tsx`, not a CJS build.** The worker has no NestJS DI yet, so `tsx` is sufficient.
  `@repo/jobs` itself builds to CJS `dist` (like `@repo/database`) so `apps/api` (tsc+node) can require it.

## Verification status

- Outbox dispatch + SKIP-LOCKED picker + effectively-once `runOnce` verified against local Postgres
  (integration 7/7, invariants 4/4).
- BullMQ enqueue/round-trip + DLQ routing are **CI-only** (require the Redis service); not exercised in
  the local gate.

## Open follow-ups (documented, not blockers)

- Redis leader election + `@nestjs/schedule` cron wiring for singleton schedulers.
- Live OpenTelemetry spans + Sentry retry-exhaustion/missed-tick alarms (shared 001 follow-up).
- Health-module surfacing of queue depth / oldest-unprocessed-outbox age / DLQ size.
- Per-queue job-payload Zod schemas as features define their queues (Art. XVIII).
