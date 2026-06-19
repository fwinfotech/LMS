# Tasks: Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation` · plan: `specs/003-jobs-events-foundation/plan.md`

> Backfilled from the built implementation (`packages/jobs`, `apps/worker`, and the three models in
> `packages/database`). One test task per code task (Art. XX). `[P]` = parallelizable (independent
> files). Built in layer order. BOOTSTRAP slice — no public REST routes, so no controller/contract-route
> tasks. Tests counted: 7 unit/integration files; integration 7/7, invariants 4/4 (see build progress).

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `@repo/jobs` package (`package.json`, `tsconfig.build.json`, ESM source →
  CJS `dist` build like `@repo/database`) depending on `@repo/database` + `@repo/shared-kernel` + `bullmq` + `ioredis`.
- [x] T002 [setup] Scaffold `apps/worker` (`package.json`, `tsconfig.json`, `src/main.ts`) running via `tsx`,
  depending on `@repo/database` + `@repo/jobs` + `@repo/shared-kernel`.

## Phase 2 — Schema & data model
- [x] T010 [schema] Add `OutboxEvent`, `ProcessedMessage`, `SchedulerRun` models to `@repo/database`'s
  `schema.prisma` (002 owns the schema); indexes `(status, available_at)` + `(tenant_id, aggregate_id)`,
  unique `(message_id, handler)`, unique `(job_name, scheduled_for)`; add the three tables to the
  test-harness TRUNCATE list.
- [x] T011 [test] Schema-backed invariant test: SKIP-LOCKED claim never double-claims a row
  (`outbox.integration.test.ts`).

## Phase 3 — Domain / contracts (pure)
- [x] T020 [domain] `envelope.ts` — versioned `EventEnvelope` + `toEnvelope(event, args)` mapping a
  `DomainEvent` to the frozen envelope (`ENVELOPE_VERSION = 1`; `tenantId`/`correlationId` optional).
- [x] T021 [test] `envelope.test.ts` — envelope shape + version stability + optional-field omission.
- [x] T022 [domain] [P] `backoff.ts` — pure `DEFAULT_BACKOFF` (5 / 1s / 60s), `backoffDelayMs` (exponential,
  capped, deterministic jitter), `shouldRetry`.
- [x] T023 [test] [P] `backoff.test.ts` — exponential growth, cap, retry-exhaustion boundary.
- [x] T024 [domain] [P] `scheduler.ts` — pure `isTickMissed(expectedAt, now, tolerance)` + `nextTick(anchor, interval, now)`.
- [x] T025 [test] [P] `scheduler.test.ts` — missed-tick detection + next-tick computation.
- [x] T026 [domain] [P] `ports.ts` — `EventBusPort` (register single-owner + dispatch), `JobOptions`,
  `JobQueuePort` (enqueue), `RunOnceResult`.

## Phase 4 — Application (use cases)
- [x] T030 [app] `event-bus.ts` — `InMemoryEventBus` with single-owner `register` (throws on duplicate
  owner, Art. XIV) + `dispatch` (throws if no subscriber).
- [x] T031 [test] Single-owner registration covered via the worker relay path + envelope/contract tests
  **(inferred: no dedicated `event-bus.test.ts`; behavior exercised through the outbox integration path).**
- [x] T032 [app] `outbox.ts` — `OutboxDispatcher.tick(batchSize)` claims a batch, hands each row to its
  single-owner handler, marks processed; on throw marks failed (retry-with-backoff or DLQ).
- [x] T033 [test] `outbox.integration.test.ts` — dispatch round-trip (deliver to subscriber), retry on
  handler failure, terminal → DLQ (`status='dead'`).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `outbox.ts` — `appendToOutbox(tx, event, args)` (write inside caller's tx) +
  `OutboxRepository` durable picker: `claimBatch` (`FOR UPDATE SKIP LOCKED`), `markProcessed`,
  `markFailed` (attempt increment, `available_at` backoff, terminal → `status='dead'`).
- [x] T041 [test] `outbox.integration.test.ts` against local Postgres (002 harness) — claim/mark + no double-claim.
- [x] T042 [infra] `idempotency.ts` — `runOnce(messageId, handler, fn, db)`: insert dedup row + run `fn`
  in the same tx; unique-violation (P2002) → `{ran:false}`; `fn` throw rolls back the dedup row so it retries.
- [x] T043 [test] `idempotency.integration.test.ts` — first run executes; duplicate short-circuits; failed
  run leaves no dedup row (effectively-once).
- [x] T044 [infra] `queue.ts` — `BullJobQueue` (`JobQueuePort`) on the single shared Redis (namespaced
  `lumen:q`, per-queue DLQ via `removeOnFail:false`, exponential backoff + max-attempts) + `createWorker` factory.
- [x] T045 [test] BullMQ round-trip + DLQ routing — **CI-only (requires the Redis service); not run in the local gate.**

## Phase 6 — Presentation
- [x] T050 [worker] `apps/worker/src/main.ts` — `WORKER_MODE`-selected §23 units (worker | scheduler |
  webhook-consumer | search-indexer | analytics-ingestion); `worker` mode runs the outbox-relay loop;
  graceful shutdown on SIGTERM/SIGINT.
- [x] T051 [test] Relay loop exercised via the outbox integration test; reserved modes log "wired by the
  owning feature" until consumed **(inferred: no dedicated worker e2e test this slice).**

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `index.ts` barrel re-exports backoff/envelope/event-bus/idempotency/outbox/ports/queue/scheduler
  so `apps/api` and `apps/worker` import via `@repo/jobs`. (Per-feature single-owner subscriber +
  `appendToOutbox` providers are registered by each consuming feature, 006+.)

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 SKIP-LOCKED durable picker never double-claims an outbox row under concurrent loops.
- [x] INV-2 Effectively-once: a duplicate `(message_id, handler)` short-circuits (`ran:false`); a failed
  handler leaves no dedup row so the message retries (at-least-once → exactly-once-effect).
- [x] INV-3 Retry exhaustion routes the row to the DLQ (`status='dead'`) — never silently dropped, never auto-purged.
- [x] INV-4 Single-owner event registration: a second owner for an event type throws (Art. XIV).
