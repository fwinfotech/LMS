# Backend Stack (reference)

Every `/speckit.plan` says "Backend per `references/backend-stack.md`." This is that contract.

## Runtime & language
- Node.js 24 LTS · TypeScript 5.9 **strict** (Art. XVII): `no any`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
  `verbatimModuleSyntax`.

## Framework & API
- **NestJS 11**, organized by business capability (Art. XII).
- **REST + OpenAPI 3.1** as the single source of truth via `@nestjs/swagger` (Art. XI).
- Typed client generated into `packages/api-client` (`@repo/api-client`) — `openapi-typescript` +
  `openapi-fetch` (Orval acceptable if TanStack hooks + MSW mocks are wanted).

## Persistence
- **PostgreSQL** (AWS Mumbai) · **Prisma 7** + `@prisma/adapter-pg`; schema at
  `packages/database/prisma/schema.prisma`.
- Prisma for CRUD/tx/repos/migrations; **raw SQL** for hot queries, reporting, row locking, queue
  picking (`FOR UPDATE SKIP LOCKED`), aggregation (Art. IX).
- Non-declarative constraints in `prisma/migrations-extra/append_only.sql` (append-only triggers on
  `audit_log` + `consent_record`, safety-delay CHECKs). Soft-delete default; read-replica routing.

## Infrastructure
- **Redis** — cache, rate limiting, token buckets, coordination, job locking (never source of truth,
  Art. VIII). Single shared provider.
- **BullMQ** for durable queues; transactional **outbox** + dispatcher; `@nestjs/schedule` for simple
  ticks; idempotency keys, retry/backoff, DLQ, missed-tick alarms (Art. VII, XIV).
- **Object storage + CDN** for media; signed URLs; never proxy large media through the API (§16).
- Dedicated **search service** (async indexing, off the request path).
- **OpenTelemetry** (traces), **Pino** (`nestjs-pino`, correlation IDs), **Sentry** (errors) (Art.
  XIII).

## Layering (Art. XII) — per module
```
<module>/
  application/  { commands/ queries/ services/ dto/ }
  domain/       { entities/ value-objects/ events/ errors/ ports/ }
  infrastructure/ { prisma/ cache/ search/ ... }   # implements domain/application ports
  presentation/ http/ { <m>.controller.ts <m>.dto.ts }
```

## Cross-cutting (provided by bootstrap 001)
- Global `ValidationPipe` (whitelist + forbidNonWhitelisted); Zod at external boundaries (Art. XVIII).
- Typed error model: machine-readable codes, correlation IDs, 403/409/422, no stack leaks (Art. X).
- `Idempotency-Key` interceptor (Redis dedup) for non-idempotent POSTs.
- Pagination/filter/sort + response envelope; `/v1` versioning + min-supported-client check.
- Rate-limit/quota module (incl. unauthenticated endpoints).
- Audit-write contract (interceptor + `AuditRecord` port).
- `@repo/shared-kernel`: base VOs, `Result`/`Either`, domain-event base, guard/decorator library.

## Deployable units (§23)
`apps/api` + `apps/worker` (modes: worker / scheduler / webhook-consumer / search-indexer /
analytics-ingestion). Start modular; do not over-split.

## Testing (Art. XX)
Vitest 4: unit (domain/use-cases/guards/validators), integration (repos/SQL/jobs/adapters), contract
(OpenAPI + generated client), async (idempotency/retry/dedup/missed-tick), load (pre-launch).
`test:invariants:gate` enforces the Article-II safety invariants.
