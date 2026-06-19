# Checklist: BOOTSTRAP — Jobs & Events Foundation

**Feature ID:** `003-jobs-events-foundation`

> A quality gate, not a task list. BOOTSTRAP slice (no spec.md): items trace to the constitution and the
> plan's Technical Context, not to FR/SC numbers. Each item is checkable. N/A items are marked with why.

## Requirements coverage (bootstrap)
- [x] Every capability in the plan is realized: outbox + dispatcher, single-owner event bus, BullMQ
  queue + DLQ, SKIP-LOCKED durable picker, effectively-once `runOnce`, retry/backoff, missed-tick helpers,
  mode-selected worker process units (§23).
- [x] No public REST routes are introduced (machinery only).
- [ ] N/A — FR-xxx / SC-xxx acceptance scenarios: bootstrap slice has no spec.md.
- [x] No `[NEEDS CLARIFICATION]` markers remain; inferences are tagged "(inferred)" in plan/tasks/research.

## Constitution compliance
- [x] Async/events (Art. VII): jobs idempotent (`runOnce`) + retry-safe with backoff; retry exhaustion
  routes to the DLQ (`status='dead'` / BullMQ failed-state); DLQ never auto-purged (`removeOnFail:false`).
- [x] Outbox & domain events (Art. XIV): state changes emitted via the transactional outbox
  (`appendToOutbox` in caller's tx); exactly one owner per event type (`InMemoryEventBus.register` throws
  on a second owner); frozen versioned envelope (`envelopeVersion = 1`).
- [x] Redis discipline (Art. VIII): Redis is BullMQ queue/coordination + locks only, never the source of
  truth; Postgres holds outbox/inbox/scheduler state.
- [x] Multi-tenancy (Art. IV): `tenant_id` carried on every outbox row + event envelope so downstream
  consumers stay tenant-scoped.
- [x] Observability (Art. XIII): `correlation_id` propagates request → outbox row → envelope; spans /
  log fields / SLO signals (queue lag, oldest-unprocessed-outbox age, DLQ size, missed ticks) documented
  — live OTel/Sentry wiring is a tracked 001 follow-up (inferred).
- [x] Clean/Hexagonal (Art. XII) & use-case purity (Art. III): ports in `ports.ts`; dispatcher/backoff/
  scheduler helpers pure of HTTP/Redis; infra (`OutboxRepository`, `BullJobQueue`) behind the ports.
- [x] Strict TS (Art. XVII): compiles clean under strict mode; no `any` in the package surface.
- [x] Raw SQL where justified (Art. IX): `FOR UPDATE SKIP LOCKED` claim/mark in raw SQL (not expressible
  in Prisma query-builder).
- [ ] N/A — Security/authz (Art. V), Privacy/consent (Art. VI), API semantics (Art. X), Contract-first
  REST (Art. XI), Frontend/a11y (Art. XVI/XIX): no public surface, no PII, no UI in this slice.
- [ ] N/A — Hash-chained audit (Art. II/IX): no sensitive user action here (the slice is the machinery
  audit later rides on).

## Tests (Art. XX)
- [x] Unit present + passing: `backoff.test.ts`, `envelope.test.ts`, `scheduler.test.ts`.
- [x] Integration present + passing: `outbox.integration.test.ts`, `idempotency.integration.test.ts`
  (local Postgres, 002 harness) — integration 7/7.
- [x] ≥1 safety-invariant in `test:invariants:gate`: no double-claim (SKIP LOCKED), effectively-once
  dedup, retry-exhaustion → DLQ, single-owner registration — invariants 4/4.
- [ ] BullMQ round-trip + DLQ-routing tests are CI-only (Redis service) — not in the local gate (noted).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green locally.
- [x] Merged to `main` (Art. XXI; `[[merge-to-main-on-completion]]`).
