# 003 — Jobs & events foundation (BOOTSTRAP setup, `/speckit.plan`-style)

> Foundation slice. TECH setup governed by the constitution; no `/speckit.specify`. Paste the block
> below into `/speckit.plan`. Anchors Articles **VII** (Reliable Async & Scheduling) and **XIV**
> (Domain Events & Outbox). Depends on 001 (API platform: shared Redis provider, ConfigModule, Pino +
> OpenTelemetry + Sentry, `@repo/shared-kernel` domain-event base) and 002 (database foundation:
> Prisma 7 + adapter-pg, `SKIP LOCKED`-friendly schema conventions, test-DB harness).

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Goal: build the async backbone shared by every later feature — a transactional outbox + dispatcher, a
domain-event bus, BullMQ queues on the single shared Redis, a Postgres FOR UPDATE SKIP LOCKED durable
picker, idempotency keys, retry/backoff/DLQ, missed-tick alarms, @nestjs/schedule wiring, and the
deployable process units (apps/worker) from §23 (modes: worker / scheduler / webhook-consumer /
search-indexer / analytics-ingestion). No business domain ships here; this is reusable machinery and
its tests.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS) — all Article-XVII flags on; build fails on
  type errors. No UI in this slice.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg) from @repo/database, Redis + BullMQ,
  @nestjs/schedule, @repo/shared-kernel (domain-event base, Result/Either), Pino + OpenTelemetry +
  Sentry (from 001), Vitest 4.
- Storage: PostgreSQL — outbox_event, processed_message (inbox/idempotency-dedup), and a
  scheduler-lock / missed-tick bookkeeping table; raw SQL for the durable picker (FOR UPDATE SKIP
  LOCKED) and outbox claim/mark. Redis — BullMQ queue + DLQ data, job-level idempotency locks, leader
  election for singleton schedulers (never source of truth, Art. VIII).
- Testing: Vitest — unit (outbox dispatcher, retry/backoff policy, idempotency wrapper, event bus),
  integration (SKIP LOCKED picker against the 002 test-DB harness, BullMQ round-trip, DLQ routing),
  async (at-least-once delivery, exactly-once-effect via dedup, retry exhaustion → DLQ, delayed jobs,
  missed-tick detection), contract (queue payload schemas + event envelope stability).
- Target Platform: api (outbox writer + event bus + idempotency in-process) and worker (BullMQ
  consumers, scheduler, durable pickers).
- Project Type: single backend monorepo — SpecKit "Web application (backend + frontend)" option with
  ONLY the backend half realized this slice: apps/api (exists) gains the events module; apps/worker is
  scaffolded new. No apps/web, apps/admin, or apps/mobile here (the 4-app monorepo extension is noted
  but not exercised by this backend-only foundation slice).
- Performance Goals: outbox dispatch end-to-end latency p95 < 2 s under nominal load; durable picker
  claims a batch of N rows with zero double-claim under 50 concurrent worker loops; scheduler tick
  jitter < 1 s; DLQ routing within the configured max-attempts (default 5, exponential backoff).
- Constraints: jobs idempotent + retry-safe with DLQ (VII); state changes emitted via the
  transactional outbox, single-subscriber-owner per event (XIV); Redis is cache/coordination only, not
  source of truth (VIII); long-running work never blocks API requests; correlation IDs propagate
  request → outbox row → job → child jobs (XIII); tenant_id carried on every outbox/event payload so
  downstream consumers stay tenant-scoped (IV).
- Scale/Scope: machinery only — no feature domain. Sized for thousands of outbox rows/min and tens of
  concurrent worker processes; horizontally scalable workers; singleton-safe scheduler.

Design notes:
- data-model.md: outbox_event (id, tenant_id, aggregate_type, aggregate_id, event_type, payload,
  envelope_version, occurred_at, processed_at, attempts, status, correlation_id) with a partial index
  on unprocessed rows; processed_message (message_id/idempotency-key, handler, result_hash,
  processed_at, unique constraint) for at-least-once → effectively-once; scheduler_run (job_name,
  scheduled_for, picked_at, leader_id) for missed-tick detection. Prisma models in @repo/database;
  the FOR UPDATE SKIP LOCKED claim/mark statements live in prisma/migrations-extra or a raw-SQL repo
  (Art. IX); intentional indexes on (status, occurred_at) and (tenant_id, aggregate_id).
- contracts/: no public REST routes this slice. Define the internal contracts instead — a stable
  domain-event envelope schema (versioned), per-queue job-payload schemas, and the DLQ record shape;
  treat these as contract-tested artifacts so later features bind to a frozen shape. Document
  operational health/readiness signals exposed via the 001 health module (queue depth, oldest
  unprocessed outbox row age, DLQ size).
- application: define ports — OutboxPort (append within the caller's transaction), EventBusPort
  (publish/subscribe with single-owner registration), JobQueuePort (enqueue/enqueueDelayed/schedule),
  IdempotencyPort (run-once wrapper keyed by message-id). The outbox-relay/dispatcher use case reads
  unprocessed rows, hands each to its single subscriber, marks processed/failed; pure of HTTP/Redis
  specifics (III/XII).
- infrastructure: Prisma/raw-SQL OutboxRepository implementing the durable picker (SKIP LOCKED, batch
  claim, attempt increment, backoff scheduling, terminal → DLQ); BullMQ adapters for JobQueuePort with
  named queues, per-queue DLQ, exponential backoff + jitter, max-attempts; Redis-backed idempotency
  locks + leader election for singleton schedulers; @nestjs/schedule wiring with a leader guard so a
  tick fires once across the fleet; missed-tick alarm comparing scheduler_run vs cron expectation.
- presentation: thin worker bootstrap — apps/worker with a mode flag (worker | scheduler |
  webhook-consumer | search-indexer | analytics-ingestion) selecting which Nest modules/queues load;
  graceful shutdown that drains in-flight jobs; the outbox-relay runs as a worker mode. apps/api hosts
  the OutboxPort/EventBusPort providers so use cases can emit transactionally.
- infrastructure (Redis): explicit BullMQ connection reuse of the single shared provider (001);
  namespaced queue keys; documented TTLs for idempotency locks; DLQ never auto-purged.
- observability: OpenTelemetry spans across enqueue → dequeue → handler → child enqueue with linked
  trace context; Pino logs carry correlation_id + job_id + attempt; metrics for queue lag, job
  success/failure, retry counts, missed ticks, DLQ size, oldest-unprocessed-outbox age; Sentry on
  retry-exhaustion and missed-tick alarms; SLOs documented (Art. XIII).
- quickstart.md: bring up Postgres + Redis (test-DB harness from 002), run apps/worker in each mode,
  emit a sample domain event through the outbox in a transaction, watch the dispatcher deliver it to a
  registered single-owner subscriber, force a failure to observe retry → backoff → DLQ, and trip a
  missed-tick alarm — proving the backbone end-to-end before any feature consumes it.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate
the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance
check at both gates.
```
