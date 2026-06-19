# Implementation Plan: API Platform (Cross-Cutting Backend Foundation)

**Feature ID:** `001-api-platform`
**Inputs:** `speckit-prompts/bootstrap/001-api-platform.plan.md` · spec: _none_
**Status:** Implemented (backfilled documentation — feature already built)

> **BOOTSTRAP / TECH slice — there is NO `spec.md`.** This is a foundation slice: cross-cutting backend
> platform with no user-facing behavior of its own, so it skipped `/speckit.specify` and went straight to
> `/speckit.plan`. Behavior is documented here as Technical Context + design notes rather than tech-agnostic
> requirements. Every feature module (006+) builds on this platform. Depends on `000-monorepo-tooling`.
>
> Implement per `.specify/memory/constitution.md`. The **Constitution Check** ran before Phase 0 research
> and was re-checked after Phase 1 design (deviation recorded in Complexity Tracking).

## Technical Context (all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). All Article-XVII flags on (`no any`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
  `useUnknownInCatchVariables`, `verbatimModuleSyntax`); build fails on type errors. (Deviation for
  `apps/**` — see Complexity Tracking.)
- **Primary Dependencies:** NestJS 11 (capability-organized modules), `@nestjs/swagger` (OpenAPI 3.1),
  `@nestjs/config`, `ioredis` (single shared provider), `nestjs-pino` + Pino, OpenTelemetry SDK +
  auto-instrumentations, `@sentry/node`, `class-validator`/`class-transformer` (internal DTOs), Zod
  (external boundaries + env validation), Redis-backed token-bucket rate limiter; `openapi-typescript` +
  `openapi-fetch` to generate `@repo/api-client`.
- **Storage:** PostgreSQL is owned by `002` — this slice defines **no schema**. It stubs the Redis
  cache/coordination provider and the `AuditRecordPort` (persistence adapter lands in 025). Redis is used
  for idempotency dedup, rate-limit/quota counters, and minimal coordination — **never a source of truth**
  (Art. VIII).
- **Testing:** Vitest — unit (guards/interceptors/pipes/decorators, shared-kernel VOs & Result/Either,
  DomainError→HTTP mapper), integration (idempotency dedup/replay, rate-limit buckets, audit interceptor
  capture against ephemeral Redis, ConfigModule fail-fast), contract (OpenAPI 3.1 doc emits envelope +
  Error + pagination components; `@repo/api-client` generates and round-trips them; `/v1` + min-client
  header enforced), async (idempotency replay/dedup under retry/concurrency).
- **Target Platform:** `api` (the `apps/api` process only — worker process units land in `003`).
- **Project Type:** SpecKit "single project" / backend service inside the Turborepo monorepo from `000`
  (`apps/api` + `packages/*`). No mobile dir; backend-only foundation slice.
- **Performance Goals:** platform overhead p95 < 5 ms added per request by the global
  middleware/interceptor chain; health/readiness p99 < 50 ms; idempotency lookup p95 < 3 ms.
- **Constraints:** typed machine-readable error model with correlation IDs and **no stack/PII leakage**;
  consent (403) / invalid-state-transition (409) / validation (422) mapping ready for downstream features;
  `Idempotency-Key` required on non-idempotent POSTs; pagination/filter/sort + response envelope on
  collections; `/v1` versioning + minimum-supported-client check; rate-limit/quota covers UNAUTHENTICATED
  paths too; tenant-context plumbing primitives provided (resolution policy lands in `006`).
- **Scale/Scope:** foundation for ~33 feature modules; the module template must add < 0.5 dev-day of
  boilerplate per new module; rate limiter sized for thousands of req/s across shared Redis.

## Constitution Check

- [x] **Gate 1 (pre-research):** no violations; one deviation recorded below (NestJS DI metadata vs. two
  strict TS flags in `apps/**`).
- [x] **Gate 2 (post-design):** re-checked. Implements SEC/OBS/PERF cross-cutting NFRs; satisfies
  Articles X, XI, XII, XIII, XVIII; provides scaffolding inherited by IV/V/VI/VII/VIII/XVII/XX.

## Design notes (as implemented)

- **`@repo/shared-kernel` (`packages/shared-kernel/src`):** framework-free building blocks the domain
  imports without any infrastructure —
  - `value-object.ts` base value-object class; `result.ts` Result/Either; `entity.ts` base
    Entity/AggregateRoot + `DomainEvent` base.
  - `errors.ts` typed `DomainError` hierarchy (ConsentRequired, InvalidStateTransition, ValidationFailed,
    NotFound, Conflict).
  - `pagination.ts` pagination primitives; `locale.ts` locale primitives (extended in 007).
  - `ports.ts` cross-cutting **ports** feature use-cases depend on: `Clock`, `IdGenerator`, `CachePort`,
    `AuditRecord` + `AuditRecordPort`, `CorrelationContext`, `EventPublisherPort`,
    `RateLimitPort`/`RateLimitDecision`. (Quota is enforced via `RateLimitPort` token buckets — no separate
    `QuotaPort` shipped (inferred).)
- **contracts/ (OpenAPI 3.1, via `@nestjs/swagger`):** base document with reusable components — the
  response **envelope** (`data` + `meta { pagination, requestId }`), the standard **Error** object (code,
  message, correlationId, details[]), **Pagination** query params (page/limit, sort, filter), and the
  `Idempotency-Key` + version/min-client headers. `/v1` registered as the version prefix.
  `@repo/api-client` generation (`openapi-typescript` + `openapi-fetch`) wired into the build so downstream
  UIs consume generated types — never hand-written. Emitted doc snapshot lives at
  `packages/api-client/openapi.json`.
- **infrastructure (`apps/api/src`):**
  - `config/` — `ConfigModule` loading typed/validated env via a Zod `env.schema.ts` (validate at boot,
    fail fast) exposed through `app-config.service.ts`.
  - `infra/redis/` — single shared Redis provider module (`redis.module.ts`) with namespaced keys and
    explicit TTLs (Art. VIII); `redis-cache.adapter.ts` implements `CachePort`;
    `redis-rate-limit.adapter.ts` implements `RateLimitPort` (token buckets).
  - `common/idempotency/` — the `Idempotency-Key` interceptor (Redis dedup, first-write-wins; replay
    returns the stored response; scoped by key + route + tenant) + `idempotency.key.ts` helper.
  - `common/ratelimit/` — rate-limit guard + `@RateLimit` decorator (per-IP for unauthenticated,
    per-principal/tenant for authenticated; standard rate-limit headers).
  - `common/audit/` — the `AuditRecord` interceptor capturing mutating-path metadata to the
    `AuditRecordPort`; `in-memory-audit.adapter.ts` default (the append-only hash-chained
    `prisma-audit.adapter.ts` lands in 025 and rebinds the token).
- **presentation (`apps/api/src/common/http`, `common/*`):** global `ValidationPipe` (`whitelist`,
  `forbidNonWhitelisted`, `transform`); global exception filter (`all-exceptions.filter.ts`) +
  `domain-error.mapper.ts` mapping `DomainError` → typed HTTP (403/409/422 + sanitized 500, no stack
  leaks) with correlationId; response-envelope interceptor (`response-envelope.interceptor.ts`); `/v1`
  prefix + minimum-supported-client header enforcement; tenant/correlation/locale request-context
  primitives (`common/tenant`, `common/correlation`, `common/locale`). The
  application/domain/infrastructure/presentation module template is the layout every later module copies.
- **observability (`apps/api/src/observability`, `main.ts`):** `nestjs-pino` structured logs with
  correlationId on every line (`logger.config.ts`); OpenTelemetry traces across HTTP (DB/queue spans wired
  by 002/003); Sentry error reporting with PII scrubbing; `/v1/health` (liveness) + `/readiness`
  (Redis + config + downstream) endpoints (`modules/health`); request-latency SLO signal. Never logs
  secrets/tokens/unredacted PII. **OpenTelemetry + Sentry live wiring is a documented follow-up** (scaffold
  present; exporters not yet pointed at a collector) (inferred from build-progress follow-ups).

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| `verbatimModuleSyntax` + `exactOptionalPropertyTypes` turned **off in `apps/**`** (kept on in `packages/**`) | NestJS relies on `emitDecoratorMetadata`/runtime DI metadata that type-only import erasure and exact-optional semantics break | Leaving both on broke NestJS dependency-injection metadata at runtime; the strict flags remain enforced across all `packages/*` (incl. the pure `@repo/shared-kernel` domain) |
