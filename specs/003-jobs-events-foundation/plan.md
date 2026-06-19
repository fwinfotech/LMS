# Implementation Plan: Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation`
**Inputs:** `speckit-prompts/bootstrap/003-jobs-events-foundation.plan.md` · spec: **none** (BOOTSTRAP)

> **BOOTSTRAP slice — there is NO `spec.md`.** Tech setup governed by `.specify/memory/constitution.md`,
> not by `/speckit.specify`. This plan documents the async backbone that was actually built. Run the
> **Constitution Check** before Phase 0 research and re-check after Phase 1 design (record any deviation
> in Complexity Tracking).
>
> Backfilled to document an already-built feature. Items not present in the source prompt but observed in
> the implementation are marked **(inferred)**.

## What this slice delivers

The async backbone shared by every later feature: a transactional outbox + dispatcher, an in-process
domain-event bus with single-owner registration, BullMQ queues on the single shared Redis, a Postgres
`FOR UPDATE SKIP LOCKED` durable picker, idempotency keys (effectively-once `runOnce`), retry/backoff +
DLQ, pure missed-tick detection helpers, and the deployable worker process units from §23
(modes: worker / scheduler / webhook-consumer / search-indexer / analytics-ingestion). No business
domain ships here — this is reusable machinery and its tests. It anchors Articles **VII** (Reliable
Async & Scheduling) and **XIV** (Domain Events & Outbox), and depends on 001 (shared Redis provider,
ConfigModule, Pino + OpenTelemetry + Sentry, `@repo/shared-kernel` domain-event base) and 002
(Prisma 7 + adapter-pg, SKIP-LOCKED-friendly schema, test-DB harness).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS) — all Article-XVII flags on; build fails
  on type errors. No UI in this slice.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`) via `@repo/database`,
  Redis + BullMQ (`bullmq` ^5.34, `ioredis` ^5.4), `@nestjs/schedule` (wiring intent),
  `@repo/shared-kernel` (domain-event base, Result/Either), Pino + OpenTelemetry + Sentry (from 001),
  Vitest 4.
- **Storage:** PostgreSQL — `outbox_event`, `processed_message` (inbox/idempotency-dedup) and
  `scheduler_run` (missed-tick bookkeeping); raw SQL `FOR UPDATE SKIP LOCKED` for the durable picker
  (claim/mark). **The three Prisma models live in `@repo/database`'s schema (002 owns the schema);
  `@repo/jobs` consumes them.** Redis — BullMQ queue + DLQ data (failed-state retention), namespaced
  keys (`lumen:q`); Redis is cache/coordination only, never source of truth (Art. VIII).
- **Testing:** Vitest — unit (backoff policy, event envelope, scheduler/missed-tick helpers),
  integration (SKIP-LOCKED picker against the 002 test-DB harness, outbox dispatch round-trip,
  effectively-once `runOnce` dedup against local Postgres). BullMQ round-trip / DLQ-routing paths are
  CI-only (require the Redis service). **(inferred from test file layout: unit tests are `*.test.ts`,
  DB-backed tests are `*.integration.test.ts`.)**
- **Target Platform:** `api` (outbox writer + event-bus + idempotency in-process) and `worker`
  (the outbox-relay dispatcher; BullMQ consumers / scheduler land with the features that own them).
- **Project Type:** single backend monorepo — SpecKit "Web application (backend + frontend)" with ONLY
  the backend half realized this slice. `apps/api` (exists) gains outbox/event-bus providers as features
  consume them; `apps/worker` is scaffolded new. No `apps/web`/`admin`/`mobile` here.
- **Performance Goals:** outbox dispatch end-to-end p95 < 2 s under nominal load; durable picker claims
  a batch of N rows with zero double-claim under 50 concurrent worker loops; scheduler tick jitter < 1 s;
  DLQ routing within max-attempts (default 5, exponential backoff capped at 60 s).
- **Constraints:** jobs idempotent + retry-safe with DLQ (VII); state changes emitted via the
  transactional outbox, single-subscriber-owner per event (XIV); Redis is cache/coordination only (VIII);
  long-running work never blocks API requests; correlation IDs propagate request → outbox row → job
  (XIII); `tenant_id` carried on every outbox/event payload so downstream consumers stay tenant-scoped (IV).
- **Scale/Scope:** machinery only — no feature domain. Sized for thousands of outbox rows/min and tens of
  concurrent worker processes; horizontally scalable workers; singleton-safe scheduler.

## Constitution Check

- [x] Gate 1 (pre-research): no violations — pure machinery; no public routes, no PII, no UI.
- [x] Gate 2 (post-design): re-checked — outbox-per-state-change (XIV), single-owner bus (XIV),
  idempotent + DLQ (VII), Redis not source of truth (VIII), `tenant_id`/`correlation_id` on the
  envelope (IV/XIII). Deviations: see Complexity Tracking.

## Design notes

- **data-model.md:** three models, all defined in `@repo/database`'s `schema.prisma`:
  - `outbox_event` (`id`, `tenant_id?`, `aggregate_type`, `aggregate_id`, `event_type`, `payload` JSON,
    `envelope_version`, `correlation_id?`, `status` = pending|processing|processed|failed|dead,
    `attempts`, `available_at`, `processed_at?`, `last_error?`, `occurred_at`, `created_at`); indexes
    `(status, available_at)` for the picker and `(tenant_id, aggregate_id)`.
  - `processed_message` (`message_id`, `handler`, `result_hash?`, `processed_at`) with a unique
    constraint `(message_id, handler)` turning at-least-once into effectively-once.
  - `scheduler_run` (`job_name`, `scheduled_for`, `picked_at`, `leader_id?`) unique
    `(job_name, scheduled_for)` for missed-tick detection.
  - The `FOR UPDATE SKIP LOCKED` claim/mark statements live in the `@repo/jobs` raw-SQL repository
    (`OutboxRepository`), not in Prisma query builder (Art. IX).
- **contracts/:** no public REST routes this slice. Internal contracts are frozen instead — a versioned
  domain-event envelope (`envelopeVersion` = 1), per-queue job-payload conventions, and the DLQ record
  shape (`status='dead'` + `last_error` for outbox; BullMQ failed-state retention for queues). These are
  contract-tested so later features bind to a stable shape. Operational health/readiness signals
  (queue depth, oldest-unprocessed-outbox-row age, DLQ size) are exposed via the 001 health module **(inferred — surfacing wiring lands as features consume it).**
- **application:** ports defined in `@repo/jobs/ports.ts` — `EventBusPort` (register single owner +
  dispatch), `JobQueuePort` (`enqueue` with delay/attempts options), plus the `runOnce` idempotency
  wrapper and the `appendToOutbox` writer. The outbox-relay use case (`OutboxDispatcher.tick`) claims a
  batch, hands each row to its handler, marks processed/failed; pure of HTTP/Redis specifics (III/XII).
- **infrastructure:** `OutboxRepository` (Prisma + raw SQL) implements the durable picker — SKIP-LOCKED
  batch claim, attempt increment, backoff scheduling via `available_at`, terminal → DLQ (`status='dead'`);
  `BullJobQueue` adapter for `JobQueuePort` with named queues, per-queue DLQ via `removeOnFail:false`,
  exponential backoff + max-attempts, namespaced (`lumen:q`); `createWorker` factory binds a BullMQ
  worker to the shared Redis; `runOnce` Redis/Postgres-backed dedup; scheduler/missed-tick helpers are
  pure functions (leader-election + `@nestjs/schedule` wiring is intended and lands with owning features) **(inferred: leader election not yet realized in code).**
- **presentation:** thin worker bootstrap — `apps/worker/src/main.ts` with a `WORKER_MODE` flag
  (worker | scheduler | webhook-consumer | search-indexer | analytics-ingestion) selecting which units
  load; the `worker` mode runs the outbox-relay loop; graceful shutdown on SIGTERM/SIGINT drains and
  disconnects. `apps/api` hosts the outbox/event-bus providers so use cases emit transactionally.
- **infrastructure (Redis):** explicit BullMQ connection reuse of the single shared provider (001);
  namespaced queue keys (`lumen:q`); DLQ never auto-purged (`removeOnFail:false`).
- **observability:** OpenTelemetry spans across enqueue → dequeue → handler; Pino logs carry
  `correlation_id` + job/attempt; metrics for queue lag, success/failure, retry counts, missed ticks,
  DLQ size, oldest-unprocessed-outbox age; Sentry on retry-exhaustion + missed-tick alarms; SLOs
  documented (Art. XIII). **(inferred: live OTel/Sentry wiring is a documented 001 follow-up; the slice
  ships the structural hooks.)**
- **quickstart.md:** bring up Postgres + Redis (002 harness), run `apps/worker` in `worker` mode, emit a
  sample event through `appendToOutbox` in a transaction, watch the dispatcher deliver it to a registered
  single-owner subscriber, force a failure to observe retry → backoff → DLQ.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Outbox/inbox/scheduler Prisma models live in `@repo/database` (002), not `@repo/jobs` | 002 owns the single schema + test-harness TRUNCATE list; one schema avoids cross-package migration drift | Duplicating models in `@repo/jobs` would fork the schema and break the shared adapter-pg client |
| `apps/worker` runs via `tsx` (not built to CJS dist) | Worker has no NestJS DI at this slice, so `tsx` is enough to run mode-selected units | Building to CJS dist (like api/database/jobs) is unnecessary overhead until the worker gains DI |
| Leader election + `@nestjs/schedule` cron wiring deferred (helpers are pure functions only) | No feature schedules ticks yet; pure `isTickMissed`/`nextTick` are the testable core | Wiring a singleton scheduler with no consumer would be dead, untested infrastructure |
