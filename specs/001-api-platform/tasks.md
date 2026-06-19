# Tasks: API Platform (Cross-Cutting Backend Foundation)

**Feature ID:** `001-api-platform` · plan: `specs/001-api-platform/plan.md`

> Backfilled to reflect what was actually set up. One test task per code task (Art. XX). `[P]` =
> parallelizable (independent files). Built in layer order: shared-kernel → config/redis → cross-cutting
> interceptors/guards → presentation chain → OpenAPI/api-client → observability/health. No Prisma schema
> here (002 owns Postgres).

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `apps/api` (NestJS 11) and `packages/shared-kernel` inside the `000` Turborepo;
  wire turbo `typecheck`/`lint`/`build`/`test` pipelines and per-package `tsconfig`/`eslint`/`vitest`.
- [x] T002 [setup] Record the `apps/**` strict-TS deviation (`verbatimModuleSyntax` +
  `exactOptionalPropertyTypes` off for NestJS DI metadata; on everywhere in `packages/**`).

## Phase 2 — Shared kernel (pure, framework-free)
- [x] T010 [domain] `value-object.ts` base VO + `result.ts` Result/Either + `entity.ts`
  Entity/AggregateRoot + `DomainEvent` base (`packages/shared-kernel/src`).
- [x] T011 [domain] `errors.ts` typed `DomainError` hierarchy (ConsentRequired, InvalidStateTransition,
  ValidationFailed, NotFound, Conflict).
- [x] T012 [domain] `pagination.ts` + `locale.ts` primitives. `[P]`
- [x] T013 [domain] `ports.ts` cross-cutting ports: `Clock`, `IdGenerator`, `CachePort`, `AuditRecord` +
  `AuditRecordPort`, `CorrelationContext`, `EventPublisherPort`, `RateLimitPort`/`RateLimitDecision`;
  re-export all via `index.ts`.
- [x] T014 [test] Unit: VO equality, Result/Either, DomainError taxonomy, pagination, locale
  (`*.test.ts` in `packages/shared-kernel/src`).

## Phase 3 — Config & Redis infrastructure
- [x] T020 [infra] Zod `config/env.schema.ts` + `config/app-config.service.ts`; validate env at boot, fail
  fast on bad env.
- [x] T021 [infra] Single shared Redis provider (`infra/redis/redis.module.ts`) with namespaced keys +
  explicit TTLs (Art. VIII); `redis-cache.adapter.ts` implements `CachePort`. `[P]`
- [x] T022 [test] Integration: ConfigModule fail-fast on bad env; Redis cache adapter get/set/del/TTL
  against ephemeral Redis.

## Phase 4 — Cross-cutting machines (interceptors / guards)
- [x] T030 [infra] Idempotency: `common/idempotency/idempotency.interceptor.ts` + `idempotency.key.ts`
  (Redis dedup, first-write-wins, replay returns stored response, scoped by key+route+tenant).
- [x] T031 [test] Unit + async: `idempotency.key.test.ts`; replay/dedup under retry & concurrency.
- [x] T032 [infra] Rate limit: `infra/redis/redis-rate-limit.adapter.ts` (token buckets) +
  `common/ratelimit/rate-limit.guard.ts` + `rate-limit.decorator.ts` (per-IP unauth, per-principal/tenant
  auth; standard headers; covers unauthenticated paths).
- [x] T033 [test] Integration: rate-limit buckets (auth + unauth) → typed 429 + headers.
- [x] T034 [infra] Audit: `common/audit/audit.interceptor.ts` + `audit.decorator.ts` capturing
  mutating-path metadata to `AuditRecordPort`; `in-memory-audit.adapter.ts` default binding (025 rebinds to
  the hash-chained Prisma adapter).
- [x] T035 [test] Integration: audit interceptor captures mutating requests to the port.

## Phase 5 — Presentation chain (global pipes / filters / interceptors)
- [x] T040 [api] Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`) wired in
  `main.ts`.
- [x] T041 [api] `common/http/domain-error.mapper.ts` + `all-exceptions.filter.ts`: DomainError → typed
  HTTP (403/409/422 + sanitized 500), correlationId attached, no stack/PII leak.
- [x] T042 [test] Unit: `domain-error.mapper.test.ts` (each DomainError → expected status + shape).
- [x] T043 [api] `common/http/response-envelope.interceptor.ts` (`data` + `meta{pagination,requestId}`).
- [x] T044 [api] `/v1` global prefix + minimum-supported-client header guard; request-context primitives
  (`common/tenant`, `common/correlation`, `common/locale`, `common/pagination/page-query.dto.ts`).

## Phase 6 — Contract & client generation
- [x] T050 [api] Base OpenAPI 3.1 document (`swagger.ts`) with reusable components: envelope, Error
  (code/message/correlationId/details[]), Pagination params, `Idempotency-Key`/version headers; `/v1`
  registered.
- [x] T051 [infra] Wire `@repo/api-client` generation (`openapi-typescript` + `openapi-fetch`) into the
  build; emitted doc snapshot at `packages/api-client/openapi.json`.
- [x] T052 [test] Contract: OpenAPI emits envelope + Error + pagination components; `@repo/api-client`
  compiles and round-trips them; `/v1` prefix + min-client header enforced.

## Phase 7 — Observability & health
- [x] T060 [infra] `observability/logger.config.ts` (nestjs-pino structured logs, correlationId per line,
  secret/PII redaction); OpenTelemetry + Sentry scaffold in `main.ts` (live exporter wiring is a follow-up).
- [x] T061 [api] `modules/health` — `/v1/health` (liveness) + `/readiness` (Redis + config + downstream).
- [x] T062 [test] Health/readiness respond green; readiness fails when Redis/config unhealthy.

## Phase 8 — Wire & module template
- [x] T070 [wire] `common/common.module.ts` + `common/tokens.ts` provide/bind the cross-cutting providers;
  `app.module.ts` composes config + Redis + global pipes/filters/interceptors/guards.
- [x] T071 [wire] application/domain/infrastructure/presentation module template — the layout every later
  feature module (006+) copies for zero-boilerplate drop-in.

## Safety invariants (Art. II — scaffolding for downstream gates)
- [x] INV-1 **Audit write contract present**: `AuditRecordPort` exists and the audit interceptor routes
  mutating-path metadata to it (append-only, hash-chained adapter realized in 025).
- [x] INV-2 **Consent-denied mapping present**: `ConsentRequired` DomainError maps to a typed 403 (the
  consumable consent gate lands in 009/025).
- [x] INV-3 **No leakage**: exception filter never emits stack traces or PII; every error carries a
  correlationId.
