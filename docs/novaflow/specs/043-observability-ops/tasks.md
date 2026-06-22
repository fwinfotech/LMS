# Tasks: Observability, Rate Limiting & Deploy/Ops

**Feature Branch**: `043-observability-ops`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/043-observability-ops/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by this project's constitution (Art. I + Development Workflow): every feature ships
at least one named safety-invariant test plus unit/integration coverage across the Vitest
`unit`/`integration`/`invariants` projects. Test tasks below are therefore mandatory, not optional.

**Organization**: Tasks are grouped by user story (US1/US2/US3) so each story is independently
implementable, testable, and deliverable.

## Named Safety Invariants (the trust spine this epic proves)

- **INV-RATELIMIT-ENVELOPE** (primary): over-limit traffic ALWAYS returns HTTP 429 in the existing
  `{ error, meta }` envelope with the machine-readable code `RATE_LIMITED` and a `Retry-After` header —
  NEVER a 500. Proven by `apps/sync-server/src/ratelimit-envelope.invariant.test.ts`.
- **INV-OBS-NONINTERFERENCE** (primary): observability never alters a request outcome — a thrown
  logger/metrics sink does not change the response status or body (logging/metrics failures are
  swallowed/degraded). Proven by `apps/sync-server/src/observability-noninterference.invariant.test.ts`.
- **INV-OBS-TENANT-ISOLATION** (supporting): no cross-workspace data, no secret/auth token, and no full
  request/response body appears in any emitted log line or metric; the metrics surface is aggregate-only.
  Proven by `apps/sync-server/src/observability-tenant-isolation.invariant.test.ts`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on uncompleted tasks)
- **[Story]**: Which user story this task serves (US1, US2, US3) or `[SETUP]`/`[FOUND]`/`[POLISH]`
- Every task names an exact NovaFlow file path

## Path Conventions

Backend service + ops artifacts inside the existing pnpm-workspaces + Turborepo monorepo. Application
code lands under `apps/sync-server/src/`; deploy/CI artifacts live at the repo root and
`apps/sync-server/`. Vitest projects resolve test files by suffix: `*.unit.test.ts` (unit),
`*.integration.test.ts` (integration), `*.invariant.test.ts` (invariants).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the new runtime dependencies and the validated config boundary that every slice reads.

- [ ] T001 [SETUP] Add runtime deps to `apps/sync-server/package.json`: `pino`, `@fastify/rate-limit`,
  `prom-client` (and run `pnpm install` so the workspace lockfile updates). No version of a domain
  package changes.

**Checkpoint**: Dependencies installed; the project still typechecks and builds.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Stand up the single validated env-config boundary and inject the request id into the error
envelope. Every user story below reads config through this boundary and relies on `req.id` in `meta`.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [FOUND] Create the validated config boundary in `apps/sync-server/src/config.ts` — a single
  `loadConfig()` that parses + validates every env var the server reads (PORT, DATABASE_URL,
  CORS_ORIGINS, LOG_LEVEL, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW, METRICS_ENABLED, SHUTDOWN_TIMEOUT_MS) with
  safe defaults, following the `resolveOrigin` pattern in `apps/sync-server/src/cors.ts`. This file is
  the single source of truth that `.env.example` (T029) must mirror (FR-028, SC-006).
- [ ] T003 [FOUND] Move CORS origin resolution to read from `config.ts` in
  `apps/sync-server/src/cors.ts` (keep `resolveOrigin` signature for `deps.cors` override; default now
  comes from the validated config) so all env access is centralized.
- [ ] T004 [FOUND] Inject the request id into every error envelope `meta` in
  `apps/sync-server/src/errors.ts` (use `req.id`) so a user-reported id is findable in logs (FR-004,
  SC-002). This is shared by US1 and US2 (the 429 envelope also gets the id).
- [ ] T005 [P] [FOUND] Unit-test the config boundary in `apps/sync-server/src/config.unit.test.ts`:
  parsing, defaults, invalid-value rejection, and a `.env.example` completeness audit asserting every
  var `loadConfig()` reads is documented in `/.env.example` (SC-006). (The audit assertion will
  initially fail until T029 lands; mark it pending-on-T029 or land both together.)

**Checkpoint**: Config boundary live; error envelopes carry the request id. User stories can begin.

---

## Phase 3: User Story 1 — Operator can observe the running service (Priority: P1) 🎯 MVP

**Goal**: Replace the disabled logger + ad-hoc `console.log` with structured JSON logging carrying a
per-request correlation id, echo the id to the caller, and expose a Prometheus-style `/metrics` surface
(request totals/latency by route·method·status, error count by code, process health).

**Independent Test**: Boot via `buildApp(...)` and `app.inject(...)` a healthy request, a not-found, and
a bad-input request; confirm each emits exactly one structured JSON completion line with a request id +
latency, the response carries the matching request-id header, and polling `/metrics` returns parseable
counters/histograms that increment with traffic — no limiter or container needed.

### Tests for User Story 1 (write first; ensure they FAIL before implementation)

- [ ] T006 [P] [US1] Unit-test logging in `apps/sync-server/src/observability/logging.unit.test.ts`:
  redaction strips auth headers/tokens and never logs full bodies; LOG_LEVEL from config is honored;
  output is valid JSON (FR-001/FR-005/FR-006).
- [ ] T007 [P] [US1] Unit-test request-id handling in
  `apps/sync-server/src/observability/request-id.unit.test.ts`: a missing correlation header mints an
  id; a supplied header is reused; an oversized / control-char id is sanitised/bounded (no log
  injection) (FR-002/FR-008, edge cases).
- [ ] T008 [P] [US1] Unit-test metrics in `apps/sync-server/src/observability/metrics.unit.test.ts`:
  counters + histograms increment; the Prometheus text exposition is parseable; label sets are
  aggregate-only (route/method/status_class/code) with no per-tenant/per-node identifiers (FR-010/FR-011).
- [ ] T009 [P] [US1] Integration-test observability in
  `apps/sync-server/src/observability.integration.test.ts`: exactly one JSON completion line per request
  containing request id + method + route + status + latency-ms; id echoed in a response header and in
  error-response `meta`; a supplied correlation header is reused end to end (FR-003/FR-004, SC-001/SC-002).
- [ ] T010 [P] [US1] Invariant-test non-interference in
  `apps/sync-server/src/observability-noninterference.invariant.test.ts` (**INV-OBS-NONINTERFERENCE**): a
  logger/metrics sink that throws does NOT change the response status or body (FR-007).
- [ ] T011 [P] [US1] Invariant-test tenant isolation in
  `apps/sync-server/src/observability-tenant-isolation.invariant.test.ts` (**INV-OBS-TENANT-ISOLATION**):
  no secret/auth token and no full body in any emitted log; `workspace_id` present for attribution but no
  cross-workspace data; the `/metrics` payload is aggregate-only (FR-005/FR-011, SC-009).

### Implementation for User Story 1

- [ ] T012 [P] [US1] Implement pino options in `apps/sync-server/src/observability/logging.ts`: JSON
  output, level from `config.ts`, redaction of auth headers/tokens, and `genReqId`/`reqId` integration
  (no full request/response bodies) (FR-001/FR-005/FR-006).
- [ ] T013 [P] [US1] Implement correlation-id mint/reuse/sanitise in
  `apps/sync-server/src/observability/request-id.ts`: reuse a sanitised + length-bounded inbound
  correlation header, else mint; set the response header; expose via `req.id` (FR-002/FR-008).
- [ ] T014 [P] [US1] Implement the prom-client registry in
  `apps/sync-server/src/observability/metrics.ts`: `http_requests_total{route,method,status_class}`,
  `http_request_duration_seconds` histogram, `http_errors_total{code}`, and default process collectors
  (uptime/memory) (FR-009/FR-010).
- [ ] T015 [US1] Implement the lifecycle wiring + metrics route in
  `apps/sync-server/src/observability/register.ts`: `onRequest`/`onResponse` hooks emit the single
  completion log line and update metrics, all error-swallowed (FR-007); register `GET /metrics` gated by
  `METRICS_ENABLED` (FR-009/FR-012). Depends on T012, T013, T014.
- [ ] T016 [US1] Wire observability into the app in `apps/sync-server/src/app.ts`: construct
  `Fastify({ logger: <pino opts>, genReqId })` from `logging.ts`/`config.ts` (replace `logger: false`),
  and call the `register.ts` wiring after CORS and before routes (FR-001). Depends on T015.

**Checkpoint**: US1 fully functional and testable independently (logging + request id + `/metrics`).

---

## Phase 4: User Story 2 — Service is protected by a baseline HTTP rate limiter (Priority: P2)

**Goal**: Wire a baseline per-caller HTTP rate limiter via `@fastify/rate-limit` that throttles through
the existing `RateLimitedError`/`RATE_LIMITED` envelope (never a 500) with `Retry-After` + standard
rate-limit headers, keyed by resolved principal else network identity, exempting `/v1/health`, with
throttle events visible in US1's observability surface.

**Independent Test**: Configure a low threshold; fire requests from one caller past the threshold within
the window — the first N succeed (carrying limit/remaining/reset headers), the (N+1)th returns 429 in the
`{ error: { code: "RATE_LIMITED" } }` envelope with `Retry-After`; a second caller is counted
independently and is not throttled; `/v1/health` is exempt.

### Tests for User Story 2 (write first; ensure they FAIL before implementation)

- [ ] T017 [P] [US2] Integration-test the limiter in
  `apps/sync-server/src/ratelimit.integration.test.ts`: N requests succeed with limit/remaining/reset
  headers, the (N+1)th returns 429 with the `RATE_LIMITED` envelope + `Retry-After`; a second caller is
  unaffected; `/v1/health` is exempt; the 429 is logged and counted in metrics (FR-013–FR-019,
  SC-004). Depends on US1 wiring for the logged/counted assertions.
- [ ] T018 [P] [US2] Invariant-test the envelope in
  `apps/sync-server/src/ratelimit-envelope.invariant.test.ts` (**INV-RATELIMIT-ENVELOPE**): over-limit
  traffic ALWAYS yields 429 with `RATE_LIMITED` in `{ error, meta }` (with the request id in `meta`) and
  a `Retry-After` header — never a 500, across varied routes/methods (FR-015, SC-004).

### Implementation for User Story 2

- [ ] T019 [US2] Implement the limiter registration in `apps/sync-server/src/ratelimit.ts`: register
  `@fastify/rate-limit` with `max`/`timeWindow` from `config.ts`; `keyGenerator` = resolved principal
  (`account:workspace`) else network identity (FR-014); `errorResponseBuilder` throws/returns the
  `RateLimitedError` `{ error, meta }` envelope with `Retry-After` (FR-015/FR-016); `allowList`/exempt
  `/v1/health` (FR-018); standard rate-limit headers enabled (FR-016). Depends on T002.
- [ ] T020 [US2] Register the limiter in `apps/sync-server/src/app.ts`: call the `ratelimit.ts`
  registration after the principal `onRequest` hook (so the principal key is resolved) and so a throttle
  flows through the existing error handler and the US1 log/metric hooks (FR-019). Depends on T019, T016.

**Checkpoint**: US1 AND US2 both work independently; throttle events appear in logs + `/metrics`.

---

## Phase 5: User Story 3 — Service is reproducibly buildable, runnable, and gated (Priority: P3)

**Goal**: Ship deploy/ops artifacts — a Dockerfile that builds + runs the sync-server, a compose stack
(server + Postgres that migrates on startup with DB-not-ready retry), a `.env.example` mirroring the
config boundary, a GitHub Actions CI workflow running the constitution's hard gate, and graceful shutdown.

**Independent Test**: From a clean checkout, build the image, bring up the compose stack, confirm the
server becomes healthy against a migrated Postgres using only `.env.example` values; run the CI gate and
confirm it executes typecheck/lint/build + the three Vitest projects; send SIGTERM and confirm graceful
drain.

### Tests for User Story 3 (write first; ensure they FAIL before implementation)

- [ ] T021 [P] [US3] Integration-test startup + graceful shutdown in
  `apps/sync-server/src/server.integration.test.ts`: migration-with-retry tolerates a not-yet-ready DB
  (retries rather than crash-loops) and fails loudly on a failed migration; on SIGTERM/SIGINT the server
  stops accepting new connections, drains in-flight requests with zero dropped responses, and closes the
  pool within the bounded window (FR-023/FR-027, SC-008). Skips cleanly when `TEST_DATABASE_URL` is unset.
- [ ] T022 [P] [US3] Unit-test the `.env.example` ↔ config audit in
  `apps/sync-server/src/env-example.unit.test.ts`: every variable `loadConfig()` reads is present in
  `/.env.example` and no real secret value is committed (FR-024, SC-006). (May be folded into T005's
  audit; kept distinct here so the deploy slice owns the drift gate.)

### Implementation for User Story 3

- [ ] T023 [US3] Implement migration-with-retry on boot in `apps/sync-server/src/server.ts`: call the
  existing `runMigrations` from `@novaflow/database` with bounded retry/backoff for a not-yet-ready DB;
  fail loudly (exit non-zero) on a migration error rather than serve a half-migrated schema (FR-023).
  Depends on T002 (config for DATABASE_URL).
- [ ] T024 [US3] Implement graceful shutdown in `apps/sync-server/src/server.ts`: on SIGTERM/SIGINT stop
  accepting new connections (`app.close()`), drain in-flight requests, and `closePool()` within
  `SHUTDOWN_TIMEOUT_MS` (config), with a hard-deadline fallback (FR-027, SC-008). Depends on T002.
- [ ] T025 [P] [US3] Create the multi-stage container build at `apps/sync-server/Dockerfile`: builder
  stage runs `pnpm install` + `turbo build`; slim `node:20` runtime stage; `CMD ["node","dist/server.js"]`.
  Build context is the repo root so `workspace:*` deps resolve (FR-021).
- [ ] T026 [P] [US3] Create `/.dockerignore` at the repo root excluding `node_modules`, `dist`, `.git`,
  `specs`, and `*.test.*` from the build context (FR-021 support).
- [ ] T027 [US3] Create `/docker-compose.yml` at the repo root: a `postgres` service with a healthcheck
  and a `sync-server` service that `depends_on` postgres healthy, runs migrations on boot (T023), exposes
  PORT, and has a healthcheck hitting `/v1/health` (FR-022/FR-023). Depends on T023, T025.
- [ ] T028 [US3] Create the CI workflow at `/.github/workflows/ci.yml`: pnpm + Node 20; run
  `turbo run typecheck lint build` then the Vitest `unit`/`integration`/`invariants` projects (the
  existing root `gate` script); optionally provision a Postgres service and set `TEST_DATABASE_URL`, else
  DB-backed tests skip cleanly; fail the pipeline on any step failure (FR-025/FR-026, SC-007).
- [ ] T029 [US3] Create `/.env.example` at the repo root enumerating every variable `config.ts`
  (`loadConfig()`) reads — DATABASE_URL, PORT, CORS_ORIGINS, LOG_LEVEL, RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW, METRICS_ENABLED, SHUTDOWN_TIMEOUT_MS — with safe defaults and no real secrets
  (FR-024, SC-005/SC-006). Satisfies the audit assertions in T005/T022. Depends on T002.

**Checkpoint**: All three user stories independently functional; the service is reproducibly buildable,
runnable, gated, and shuts down gracefully.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Adversarial hardening (rate limiting is on the constitution's risky-slice list), docs, and
final verification.

- [ ] T030 [P] [POLISH] Adversarial red-team pass on the limiter + observability in
  `apps/sync-server/src/ratelimit-adversarial.integration.test.ts`: window-boundary quota doubling, an
  anonymous (principal-less) flood keyed by network identity stays bounded, a hostile/oversized
  correlation header cannot forge or pollute log lines, and no cross-tenant data leaks into `/metrics`
  (Edge Cases; Adversarial review in plan).
- [ ] T031 [P] [POLISH] Document the known limitation in `specs/043-observability-ops/quickstart.md`: the
  baseline limiter is per-process (running N instances multiplies the effective limit); a
  distributed/shared-store (Redis) limiter is an explicit out-of-scope follow-up (FR-020).
- [ ] T032 [POLISH] Run the full hard gate locally (`pnpm gate`) and the `quickstart.md` validation
  (build image, bring up compose, poll `/metrics` + `/v1/health`, trip the limiter); fix any drift.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately.
- **Foundational (Phase 2)**: depends on Setup (T001). BLOCKS all user stories — `config.ts` and the
  error-envelope request id are shared by every slice.
- **User Story 1 (Phase 3, P1)**: depends on Foundational. The MVP; no dependency on US2/US3.
- **User Story 2 (Phase 4, P2)**: depends on Foundational; its limiter registration (T019) needs only
  `config.ts`. Its app wiring (T020) and "logged + counted" assertions (T017) depend on US1's hooks
  (T016) — so US2 is fully verifiable only after US1, though the limiter logic is independent.
- **User Story 3 (Phase 5, P3)**: depends on Foundational (config + migration boot). Independent of
  US1/US2 logic, but its CI gate (T028) runs whatever tests exist and its `.env.example` (T029) closes
  the audit opened in T005/T022.
- **Polish (Phase 6)**: depends on US1, US2, and US3 being complete.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation (constitution: invariant-first).
- US1: `logging.ts`/`request-id.ts`/`metrics.ts` (T012–T014) before `register.ts` (T015) before the
  `app.ts` wiring (T016).
- US2: `ratelimit.ts` (T019) before the `app.ts` registration (T020).
- US3: `server.ts` migration/shutdown edits (T023, T024) before `docker-compose.yml` (T027); Dockerfile
  (T025) before compose (T027); `config.ts` (Phase 2) before `.env.example` (T029).

### Critical path

T001 → T002 → {T004, T016} → T020 (US2 fully wired) and T002 → {T023, T024} → T027 (compose) → T032.

---

## Parallel Opportunities

- **Setup**: T001 is the only task.
- **Foundational**: T005 (config unit test) is `[P]` against the implementation edits T002/T003/T004,
  though it asserts T002's surface.
- **US1 tests**: T006, T007, T008, T009, T010, T011 are all `[P]` (distinct files).
- **US1 implementation**: T012, T013, T014 are `[P]` (distinct files under `observability/`); they
  converge at T015, then T016.
- **US2 tests**: T017, T018 are `[P]` (distinct files).
- **US3 tests**: T021, T022 are `[P]` (distinct files).
- **US3 artifacts**: T025 (Dockerfile) and T026 (.dockerignore) are `[P]`; T023/T024 (both edit
  `server.ts`) are sequential with each other.
- **Cross-story**: once Foundational completes, US1 / US2-limiter-logic / US3-artifacts can be staffed in
  parallel by different developers; they integrate at the `app.ts` wiring (US2) and the CI/quickstart
  verification (US3).
- **Polish**: T030 and T031 are `[P]`; T032 runs last.
