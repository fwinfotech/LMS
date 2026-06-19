# Quickstart: API Platform

**Feature ID:** `001-api-platform` · plan: `specs/001-api-platform/plan.md`

How to run and verify the backend foundation. This is the platform every feature module (006+) boots on.

## Prerequisites

- Node.js 24 LTS, pnpm, and a running Redis (e.g. `redis://localhost:6379`).
- Env validated at boot by `apps/api/src/config/env.schema.ts` — the process fails fast if config is
  missing/invalid. (Dev defaults exist where safe.)

## Run

```bash
pnpm install
pnpm --filter @repo/api dev      # boots apps/api (NestJS 11)
```

Build / start (production-style):

```bash
pnpm --filter @repo/api build    # tsc -p tsconfig.build.json
pnpm --filter @repo/api start    # node dist/main.js
```

Regenerate the typed client after any contract change:

```bash
pnpm --filter @repo/api openapi:emit    # emits the OpenAPI 3.1 doc
# then api-client generation runs in the build (openapi-typescript + openapi-fetch)
```

## Verify the foundation

1. **Health/readiness green** — `GET /v1/health` (liveness) and `GET /readiness` (Redis + config +
   downstream checks) return 200.
2. **OpenAPI 3.1 served** — the Swagger doc is reachable; reusable components present: response envelope
   (`data` + `meta{pagination,requestId}`), Error (`code`, `message`, `correlationId`, `details[]`),
   pagination params, and the `Idempotency-Key` / version headers. Snapshot at
   `packages/api-client/openapi.json`.
3. **`@repo/api-client` compiles** — regenerated from the doc and round-trips the envelope + error shapes.
4. **Idempotent POST replay** — a non-idempotent POST with the same `Idempotency-Key` returns the cached
   first response instead of executing twice (Redis dedup, first-write-wins, scoped by key+route+tenant).
5. **Typed 429** — repeated unauthenticated requests beyond the limit return the typed 429 with standard
   rate-limit headers (rate limiting covers unauthenticated paths too).
6. **Typed 422** — a request that violates validation returns the typed 422 envelope with a `correlationId`
   and no stack trace / PII.

## Run the tests

```bash
pnpm --filter @repo/shared-kernel test     # VOs, Result/Either, DomainError taxonomy, pagination, locale
pnpm --filter @repo/api test               # mapper, idempotency key, guards/interceptors
pnpm turbo run test:integration            # idempotency dedup/replay, rate-limit buckets, audit capture, config fail-fast
pnpm gate                                  # typecheck + lint + build + unit + integration + invariants
```

## Notes

- Redis is coordination only, never a source of truth (Art. VIII). Postgres is owned by `002`.
- The `AuditRecordPort` is bound to an in-memory adapter here; `025` rebinds it to the append-only,
  hash-chained Prisma adapter with no caller changes.
- OpenTelemetry + Sentry are scaffolded but live exporter wiring is a documented follow-up.
