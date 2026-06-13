# 001 — API Platform · BOOTSTRAP (`/speckit.plan`)

> FOUNDATION slice — TECH setup, no `/speckit.specify`. This is the cross-cutting backend platform
> every feature (006+) builds on. Paste the block below into `/speckit.plan`. Depends on 000
> (monorepo & tooling) already delivered.

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking). Scope: stand up the
runnable backend platform `apps/api` plus `@repo/shared-kernel` and `@repo/api-client` generation —
the clean/hexagonal module template and every cross-cutting machine (validation, typed errors,
observability, config, Redis, health, OpenAPI, idempotency, pagination/envelope, versioning,
rate-limit/quota, audit-write contract) so feature modules can be dropped in with zero boilerplate.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS) — all Article-XVII flags on (no any,
  noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitOverride, useUnknownInCatchVariables,
  verbatimModuleSyntax); build fails on type errors.
- Primary Dependencies: NestJS 11 (capability-organized modules), @nestjs/swagger (OpenAPI 3.1),
  @nestjs/config, ioredis (single shared provider), nestjs-pino + Pino, OpenTelemetry SDK + auto-
  instrumentations, @sentry/node, class-validator/class-transformer (internal DTOs), Zod (external
  boundaries), @nestjs/throttler-style rate limiter backed by Redis token buckets; openapi-typescript +
  openapi-fetch to generate @repo/api-client.
- Storage: PostgreSQL is owned by 002 — this slice does NOT define schema; it only stubs the Redis
  cache/coordination provider and the AuditRecord port (persistence adapter lands in 025). Redis used
  for idempotency dedup, rate-limit/quota counters, min-client coordination (never source of truth).
- Testing: Vitest — unit (guards/interceptors/pipes/decorators, shared-kernel VOs & Result/Either,
  error mapper), integration (idempotency dedup, rate-limit buckets, audit interceptor capture against
  ephemeral Redis), contract (OpenAPI 3.1 doc emits, generated @repo/api-client compiles & round-trips
  the envelope + error shapes), async (idempotency replay/dedup under retry).
- Target Platform: api (the worker process units land in 003; this slice ships only apps/api).
- Project Type: SpecKit "single project" / backend service inside the Turborepo monorepo from 000
  (apps/api + packages/*). No mobile dir; no 4-app extension (this is a backend-only foundation slice).
- Performance Goals: platform overhead p95 < 5 ms added per request by the global middleware/interceptor
  chain; health/readiness respond p99 < 50 ms; idempotency lookup p95 < 3 ms.
- Constraints: typed machine-readable error model with correlation IDs and NO stack/PII leakage; consent
  (403) / invalid-state-transition (409) / validation (422) mapping ready for downstream features;
  Idempotency-Key required on non-idempotent POSTs; pagination/filter/sort + response envelope on
  collections; /v1 versioning + minimum-supported-client check; rate-limit/quota covers UNAUTHENTICATED
  paths too; tenant-context plumbing primitives provided (resolution policy itself lands in 006).
- Scale/Scope: foundation for ~33 feature modules; must add <0.5 dev-day of boilerplate per new module
  via the module template; rate limiter sized for thousands of req/s across shared Redis.

Design notes:
- contracts/: author the base OpenAPI 3.1 document via @nestjs/swagger with reusable components —
  the response envelope (data + meta{ pagination, requestId }), the standard Error object (code,
  message, correlationId, details[]), the Pagination query params (page/limit OR cursor, sort, filter),
  and the Idempotency-Key + Accept-Version / min-client headers. Register /v1 as the version prefix.
  Wire @repo/api-client generation (openapi-typescript + openapi-fetch) into the build so downstream
  UIs consume types — never hand-written.
- application: define the cross-cutting PORTS that feature use-cases depend on — AuditRecord port (write
  contract), CachePort/coordination, Clock, IdGenerator, CorrelationContext, RateLimit/QuotaPort. Keep
  these framework-free interfaces in @repo/shared-kernel so the domain imports no infrastructure.
- @repo/shared-kernel (packages/shared-kernel): base value-object class, Result/Either, base domain
  Entity/AggregateRoot + DomainEvent base, a typed DomainError hierarchy (ConsentRequired,
  InvalidStateTransition, ValidationFailed, NotFound, Conflict), and the guard/decorator library
  (@CurrentTenant, @CorrelationId, @Idempotent, @RequirePermission stubs, Paginated() decorator).
- infrastructure: ConfigModule loading typed/validated env (validate at boot, fail fast); a single
  shared Redis provider module (namespaced keys, explicit TTLs, Art. VIII); the Idempotency-Key
  interceptor (Redis dedup: first-write-wins, replay returns the stored response, scoped by key+route+
  tenant); the rate-limit/quota module (Redis token buckets; per-IP for unauthenticated, per-principal/
  tenant for authenticated; standard rate-limit headers); the AuditRecord interceptor that captures
  mutating-path metadata to the AuditRecord port (single source — 025 supplies the append-only adapter,
  not via outbox).
- presentation: global ValidationPipe (whitelist:true, forbidNonWhitelisted:true,
  transform:true); a global exception filter mapping DomainError → typed HTTP responses (403/409/422 +
  500 sanitized, no stack leaks) with correlationId; a response-envelope interceptor; a version guard
  enforcing /v1 + the minimum-supported-client header check; thin module template scaffold
  (application/ domain/ infrastructure/ presentation/ per backend-stack layering) developers copy per
  feature.
- observability: nestjs-pino structured logs with correlationId on every line; OpenTelemetry traces
  across HTTP (DB/queue spans wired by 002/003); Sentry error reporting with PII scrubbing; /health
  (liveness) and /readiness (Redis + config + downstream checks) endpoints; emit the Art-XIII request-
  latency signal and document the platform SLOs. NEVER log secrets/tokens/unredacted PII.
- quickstart.md: `pnpm --filter @repo/api dev` boots the API; show /v1/health + /readiness green, the
  OpenAPI 3.1 doc served, @repo/api-client regenerated and compiling, an idempotent POST replay
  returning the cached response, a rate-limited unauthenticated request returning the typed 429, and a
  validation failure returning the typed 422 envelope with a correlationId.

Tests this feature ships (Art. XX): unit — shared-kernel VOs/Result/Either, DomainError→HTTP mapper,
ValidationPipe behavior, guards/decorators; integration — idempotency dedup & replay, rate-limit token
buckets (auth + unauth), audit interceptor capture to the port, ConfigModule fail-fast on bad env;
contract — OpenAPI 3.1 emits the envelope + Error + pagination components, @repo/api-client generates
and round-trips them, /v1 prefix + min-client header enforced; async — idempotency replay under retry/
concurrency. No Article-II domain invariants are owned here (this is the platform), but the audit-
append-only and consent-denied invariant SCAFFOLDING (port + 403 mapping) must be in place for 009/025.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate
the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance
check at both gates.
```

**Implements SEC, OBS, PERF (cross-cutting NFRs); satisfies Articles X, XI, XII, XIII, XVIII (and
inherits IV/V/VI/VII/VIII/XVII/XX scaffolding). Reuses/establishes `@repo/shared-kernel`. Depends on
000.**
