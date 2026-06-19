# Research: API Platform (Cross-Cutting Backend Foundation)

**Feature ID:** `001-api-platform` · plan: `specs/001-api-platform/plan.md`

Key setup decisions and rationale. Brief by design — this is a bootstrap/tech slice.

## Decisions

- **NestJS 11, capability-organized modules + clean/hexagonal layering.** Chose the
  application/domain/infrastructure/presentation layout so the domain imports zero infrastructure
  (Art. XII) and so every feature module (006+) is a copy-paste drop-in (< 0.5 dev-day boilerplate goal).
- **Framework-free `@repo/shared-kernel`.** Value-objects, Result/Either, Entity/AggregateRoot,
  `DomainEvent`, typed `DomainError` hierarchy, and the cross-cutting **ports** live in a pure package so
  the domain never depends on NestJS/Redis/Prisma. Ports (`Clock`, `IdGenerator`, `CachePort`,
  `AuditRecordPort`, `CorrelationContext`, `EventPublisherPort`, `RateLimitPort`) are interfaces only;
  adapters bind in `apps/api`.
- **OpenAPI-first (Art. XI) with generated client (Art. XI/XVIII).** Base OpenAPI 3.1 doc authored via
  `@nestjs/swagger` with reusable components (envelope, Error, pagination, idempotency/version headers);
  `@repo/api-client` is generated (`openapi-typescript` + `openapi-fetch`), never hand-written, so UI
  types stay in lockstep with the contract.
- **Typed error model.** A single `DomainError` taxonomy maps deterministically to HTTP: ConsentRequired→403,
  InvalidStateTransition→409, ValidationFailed→422, NotFound→404, Conflict→409, everything else→sanitized
  500. Every response carries a correlationId; no stack traces or PII ever leak (SEC NFR).
- **Redis is coordination, never truth (Art. VIII).** A single shared `ioredis` provider with namespaced
  keys and explicit TTLs backs idempotency dedup, rate-limit token buckets, and minimal coordination.
  PostgreSQL (002) is the only source of truth.
- **Idempotency as a first-class interceptor.** `Idempotency-Key` on non-idempotent POSTs → Redis dedup
  with first-write-wins; replays return the stored response; scoped by key + route + tenant so the same key
  can't collide across routes/tenants.
- **Rate-limit/quota covers unauthenticated paths.** Token buckets keyed per-IP for unauthenticated and
  per-principal/tenant for authenticated callers, with standard rate-limit headers and a typed 429 — public
  routes (e.g. later auth/verify endpoints) are protected from day one.
- **Audit write contract stubbed now, persisted later.** The `AuditRecordPort` + audit interceptor capture
  mutating-path metadata immediately, bound to an in-memory adapter; the append-only, hash-chained Prisma
  adapter rebinds the token in 025 — no downstream code change required.
- **Config validated at boot, fail-fast.** Env parsed by a Zod schema (`env.schema.ts`); the process
  refuses to start on invalid/missing config rather than failing at first request.
- **Structured observability.** `nestjs-pino` emits structured logs with a correlationId on every line and
  redacts secrets/PII; OpenTelemetry + Sentry are scaffolded in `main.ts`.

## Rationale highlights / tradeoffs

- **Strict-TS deviation in `apps/**`.** `verbatimModuleSyntax` and `exactOptionalPropertyTypes` were turned
  **off in `apps/**`** because NestJS DI depends on runtime decorator metadata that type-only import erasure
  breaks; both flags stay **on across `packages/**`**, so the pure domain (`@repo/shared-kernel`) keeps full
  Article-XVII strictness. (Also: ESLint `consistent-type-imports` is off for `apps/**` for the same DI
  reason.)
- **Quota via the rate-limit port.** No separate `QuotaPort` was shipped; quota is expressed as token-bucket
  limits through `RateLimitPort` (inferred from the implemented `ports.ts`).
- **No Postgres schema here.** 002 owns the database; this slice only provides the Redis provider and the
  audit/event ports so feature modules drop in without re-plumbing.

## Deferred / follow-ups

- OpenTelemetry + Sentry **live wiring** (exporters → collector) and Redis integration tests in CI.
- The append-only hash-chained `AuditRecord` persistence adapter (delivered in 025).
- Tenant-context **resolution policy** (this slice ships the plumbing primitives only; policy lands in 006).
