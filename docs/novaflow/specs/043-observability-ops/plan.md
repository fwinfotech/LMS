# Implementation Plan: Observability, Rate Limiting & Deploy/Ops

**Branch**: `043-observability-ops` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/043-observability-ops/spec.md`

## Summary

Make the NovaFlow sync-server operable, defensible, and reproducibly deployable without changing the
graph model. Three independent slices: (1) replace the disabled Fastify logger and ad-hoc `console.log`
with structured pino JSON logging carrying a per-request correlation id (reused from a caller header or
minted), and expose a Prometheus-style `/metrics` surface (request totals/latency by route·method·status,
error count by machine-readable code, process health); (2) wire a baseline per-caller HTTP rate limiter
via `@fastify/rate-limit` that throttles through the *existing* `RateLimitedError`/`RATE_LIMITED`
envelope (never a 500) with `Retry-After` + standard rate-limit headers, keyed by resolved principal
else network identity, exempting `/v1/health`; (3) ship deploy/ops artifacts — a multi-stage Dockerfile
running the sync-server, a docker-compose stack (server + Postgres that migrates on startup), a
`.env.example` enumerating every variable read through a new validated config boundary, a GitHub Actions
CI workflow running the constitution's hard gate, and graceful shutdown (drain + pool close).

Technical approach: a small `apps/sync-server/src/observability/` module (logging + metrics + request
id) hooks into the existing Fastify lifecycle (`onRequest`/`onResponse`) created in `app.ts`; a new
`apps/sync-server/src/config.ts` centralizes validated env (extending the pattern already used by
`cors.ts`/`resolveOrigin`); rate limiting is a thin registration that maps the plugin's exceed-callback
onto `RateLimitedError`; `server.ts` gains startup migration-with-retry and SIGTERM/SIGINT graceful
shutdown. No new database tables, no graph node/edge types, no domain-package changes — this is
cross-cutting process instrumentation plus repo-root build/CI artifacts.

## Technical Context

**Language/Version**: TypeScript 5.7, `strict` everywhere; ESM (`"type": "module"`); Node >= 20 (target
20 LTS for the container base image to match `engines.node`).

**Primary Dependencies**: Fastify 5 + `@fastify/cors` (existing) in `apps/sync-server`; new runtime deps
on `apps/sync-server`: `pino` (Fastify's first-party logger) + `pino-http` semantics via Fastify's
built-in logger integration, `@fastify/rate-limit` (per-instance limiter), and `prom-client` (metrics
registry + default process collectors + a Prometheus text exposition). Reuses
`@novaflow/shared-kernel` (`RateLimitedError`, `errorEnvelope`, `envelope`) and `@novaflow/database`
(`getPool`, `runMigrations`, `closePool`). No new domain package.

**Storage**: PostgreSQL via raw `pg` (`packages/database`). This epic adds **no tables and no
migrations**. Rate-limit counters and metric series are in-process/ephemeral by design (documented
limitation FR-020); the compose Postgres exists to run *existing* migrations on startup, not to store
new observability state.

**Testing**: Vitest projects `unit` (`*.unit.test.ts`), `integration` (`*.integration.test.ts`),
`invariants` (`*.invariant.test.ts`) per `vitest.config.ts`. Logging/metrics/limiter tests drive a real
`buildApp(...)` instance via `app.inject(...)` (no live socket, no DB needed for the observability +
limiter slices). DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset (`hasTestDb` harness).

**Target Platform**: Linux x86-64 container (sync-server); the metrics/logs are consumed by a standard
Prometheus scraper + JSON log collector. Web (`apps/web`, React 19 + Vite) and mobile (`apps/mobile`,
bare RN) are unaffected by this epic except that `apps/web` already maps the `RATE_LIMITED` code in
`@novaflow/api-client`, so the new 429 path is client-correct with zero client change.

**Project Type**: Backend service + ops artifacts within an existing pnpm-workspaces + Turborepo
monorepo. The runnable unit is `apps/sync-server`; deploy artifacts live at the repo root.

**Performance Goals**: Observability overhead is bounded — one structured completion log line per
request and O(1) metric updates; logging/metrics MUST NOT add a failure mode (FR-007). The limiter's
default threshold/window must not impede normal interactive use (FR-017); default chosen generous (e.g.
300 req/min/caller) and env-overridable. Graceful shutdown drains within a bounded window (default 10s).

**Constraints**: Strict TS, boundary validation for all new env (Art. X); never a 500 for over-limit
traffic (Art. IX); no secrets/tokens/full bodies in logs or metrics (FR-005/FR-011, Art. II); the
metrics surface is aggregate-only and never cross-tenant; logging redaction is mandatory; the limiter
keys must not let one caller throttle another (FR-014). All new config flows through the validated config
boundary so `.env.example` and code cannot drift (FR-028, SC-006).

**Scale/Scope**: One service instance per process (baseline limiter is per-instance — running N behind a
load balancer multiplies the effective limit; distributed/Redis store is an explicit out-of-scope
follow-up). Scope of change: ~6 new files under `apps/sync-server/src` + edits to `app.ts`/`server.ts`,
plus ~5 repo-root artifacts (Dockerfile, .dockerignore, docker-compose.yml, .env.example, CI workflow).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Relevance | Status |
|-----------|-----------|--------|
| I. Graph integrity & invariants | No graph nodes/edges added. The required named safety invariant is operational: a 429 always carries `RATE_LIMITED` in the `{ error, meta }` envelope (never a 500), and observability never alters a response outcome (logging/metrics failure is swallowed). | **PASS** — invariant named + tested (`ratelimit-envelope.invariant.test.ts`, `observability-noninterference.invariant.test.ts`). |
| II. Multi-tenancy — workspace isolation | Logs carry `workspace_id` for attribution only; metrics are aggregate-only with no per-tenant/per-node identifiers; no log/metric path can surface workspace A data to workspace B. | **PASS** — enforced by redaction config + aggregate-only label sets; asserted in `observability-tenant-isolation.invariant.test.ts`. |
| III. Authorization — node/edge RBAC | No authz change. The limiter keys off the *already-resolved* principal (today the header stand-in) at the same resolution point, so it stays correct when real auth lands. `/metrics` exposure is a config toggle; network-level scrape restriction is the deployment's job (FR-012, assumption). | **PASS** — no new privileged action; principal resolution untouched. |
| V. Temporal & append-only | No writes to `crdt_ops`/`audit_log`; no new triggers. Observability is read-only emission. | **PASS** — N/A, no append-only surface touched. |
| VI. Idempotency & exactly-once | Existing idempotency middleware (`idempotency.ts`) is unaffected; the limiter runs before/independent of it and never produces a duplicate effect. Request-id correlation is logged alongside any `Idempotency-Key`. | **PASS** — no change to write idempotency. |
| VII. Sandbox & egress safety | Not exercised by this epic (no untrusted code). Noted only because metrics/logging code runs in-process and must itself be failure-isolated (FR-007), which is the spirit of "instrumentation never starves the request". | **PASS** — instrumentation is non-blocking + error-swallowed. |
| IX. API & error discipline | The 429 reuses `RateLimitedError`/`RATE_LIMITED` and the existing `{ error, meta }` envelope + `errors.ts` handler — no new envelope shape; never a 500 for over-limit. Request id is injected into error `meta` and a response header. `/metrics` and `/v1/health` stay outside `/v1` data semantics intentionally (operational endpoints). | **PASS** — extends the existing error handler; envelope shape unchanged. |
| X. Clean / hexagonal architecture | All new config read through one validated boundary (`config.ts`, extending the `resolveOrigin` env pattern); observability is a thin Fastify-lifecycle adapter, not domain logic; no domain package gains an infrastructure dependency. Deploy artifacts are repo-root, not in domain code. | **PASS** — config boundary + thin presentation adapter; domain packages untouched. |

**Quality gate (Development Workflow)**: This epic *creates* the CI that runs the hard gate
(`turbo run typecheck lint build` + Vitest `unit`/`integration`/`invariants`), so the constitution's
gate becomes enforced-on-every-change rather than local-only — a direct strengthening, not a deviation.
DB-backed tests skip cleanly without `TEST_DATABASE_URL` (existing `hasTestDb` harness), satisfying the
"never red merely for an absent database" rule (FR-026, SC-007).

**Adversarial review**: rate limiting is a public-surface defense and is on the constitution's risky-slice
list → tasks include a focused red-team pass (window-boundary quota doubling, anonymous flood keying,
log-injection via hostile correlation header, cross-tenant leakage in metrics) beyond the invariant
suites.

No deviations → **Complexity Tracking is empty.**

## Project Structure

### Documentation (this feature)

```text
specs/043-observability-ops/
├── plan.md              # This file
├── spec.md              # Already written
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output — operational entities (request ctx, rate bucket, metric series, deploy config); no DB tables
├── quickstart.md        # Phase 1 output — build image, bring up compose, poll /metrics + /v1/health, trip the limiter
├── contracts/           # Phase 1 output — /metrics exposition contract, 429 envelope+headers contract, request-id header contract
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/sync-server/
├── Dockerfile                              # NEW — multi-stage: pnpm install+turbo build → slim node:20 runtime; CMD node dist/server.js
├── package.json                            # EDIT — add deps: pino, @fastify/rate-limit, prom-client
└── src/
    ├── app.ts                              # EDIT — Fastify({ logger: <pino opts> }); register observability + ratelimit; principal hook unchanged
    ├── server.ts                           # EDIT — run migrations-with-retry on boot; SIGTERM/SIGINT graceful drain + closePool; bounded timeout
    ├── config.ts                           # NEW — validated env boundary (PORT, DATABASE_URL, CORS_ORIGINS, LOG_LEVEL, RATE_LIMIT_MAX/WINDOW, METRICS_ENABLED); single source of truth for .env.example
    ├── errors.ts                           # EDIT — inject request id into every error envelope `meta` (req.id) so SC-002 holds
    ├── cors.ts                             # (reused) — resolveOrigin pattern is the template for config.ts; CORS values move behind config.ts
    ├── observability/
    │   ├── logging.ts                      # NEW — pino options: JSON, level from config, redaction (auth headers/tokens/bodies), request-id genReqId + reuse of inbound correlation header (sanitised/bounded)
    │   ├── request-id.ts                   # NEW — mint/reuse/sanitise correlation id; set response header; expose via req.id
    │   ├── metrics.ts                      # NEW — prom-client Registry: http_requests_total{route,method,status_class}, http_request_duration_seconds histogram, http_errors_total{code}, default process collectors
    │   └── register.ts                     # NEW — wires onRequest/onResponse hooks → log line + metric updates (error-swallowed), and the GET /metrics route gated by METRICS_ENABLED
    ├── ratelimit.ts                        # NEW — register @fastify/rate-limit; keyGenerator = principal (account:workspace) ?? network identity; errorResponseBuilder → RateLimitedError envelope + Retry-After; allowList /v1/health
    ├── observability/logging.unit.test.ts          # NEW (unit) — redaction strips secrets; correlation id sanitised/bounded; level honored
    ├── observability/metrics.unit.test.ts          # NEW (unit) — counters/histograms increment; exposition is parseable; aggregate-only labels
    ├── config.unit.test.ts                         # NEW (unit) — env parsing + defaults + .env.example completeness audit (every read var is documented — SC-006)
    ├── ratelimit.integration.test.ts               # NEW (integration) — N succeed then 429 envelope + Retry-After + rate-limit headers; second caller unaffected; /v1/health exempt
    ├── observability.integration.test.ts           # NEW (integration) — one JSON completion line/request with req id + latency; id echoed in response header + error meta; throttle event logged + counted
    ├── ratelimit-envelope.invariant.test.ts        # NEW (invariant) — over-limit ALWAYS RATE_LIMITED in { error, meta }, never 500
    ├── observability-noninterference.invariant.test.ts # NEW (invariant) — a thrown logger/metrics sink does not change the response status/body
    └── observability-tenant-isolation.invariant.test.ts # NEW (invariant) — no cross-workspace data + no secrets in any emitted log/metric

# Repo root — deploy/ops artifacts (NONE exist today)
Dockerfile?                                 # (lives at apps/sync-server/Dockerfile — build context = repo root for workspace deps)
.dockerignore                               # NEW — node_modules, dist, .git, specs, *.test.* out of build context
docker-compose.yml                          # NEW — services: postgres (healthcheck) + sync-server (depends_on healthy, runs migrations on boot, healthcheck = /v1/health)
.env.example                                # NEW — every var config.ts reads, with safe defaults, no real secrets (FR-024, SC-006)
.github/
└── workflows/
    └── ci.yml                              # NEW — pnpm + node 20; `turbo run typecheck lint build`; vitest unit/integration/invariants; optional Postgres service → sets TEST_DATABASE_URL else tests skip
turbo.json                                  # (reused) — no change; CI invokes existing tasks
package.json (root)                         # (reused) — `gate` script already encodes the hard gate; CI calls it / its parts

# Untouched by this epic (listed to scope the blast radius)
apps/web/**                                 # React 19/Vite — no change; api-client already maps RATE_LIMITED
apps/mobile/**                              # bare RN — no change
packages/database/**                        # getPool/runMigrations/closePool reused as-is; no new migration
packages/shared-kernel/**                   # RateLimitedError/errorEnvelope reused as-is; no new error code
packages/{graph-core,novaql,crdt,permissions,...}  # domain packages — no change
```

**Structure Decision**: Backend-service-plus-ops within the existing monorepo. All application code lands
in `apps/sync-server/src` — a self-contained `observability/` directory plus three flat files
(`config.ts`, `ratelimit.ts`, and edits to `app.ts`/`server.ts`/`errors.ts`) — because this is
cross-cutting Fastify-lifecycle instrumentation, not reusable cross-platform domain logic, so it does
**not** belong in a `packages/*` domain package (Art. X: domain stays infra-free; this is infra). The
one genuinely shared concept (`RateLimitedError`/`RATE_LIMITED`, the `{ error, meta }` envelope) already
lives in `@novaflow/shared-kernel` and is reused, not duplicated. Deploy/CI artifacts live at the repo
root (and `apps/sync-server/Dockerfile`) where the toolchain expects them. The Dockerfile build context
is the repo root so workspace (`workspace:*`) deps resolve. No new package is created and no existing
domain package is modified.

## Complexity Tracking

> No constitution deviations. This epic adds no new architectural patterns, no new database tables, no
> new domain package, and reuses the existing error/envelope/config conventions. Section intentionally
> empty.
