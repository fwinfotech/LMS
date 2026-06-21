# Feature Specification: Observability, Rate Limiting & Deploy/Ops

**Feature Branch**: `043-observability-ops`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-3 product floor: structured logging with request ids + a /metrics surface (today the server runs with logging disabled and bare console.log, operationally blind); a baseline HTTP rate limiter (RateLimitedError(429) is defined but wired nowhere — there is NO http limiter at all; distributed/Redis is a follow-up); deploy artifacts — Dockerfile, docker-compose (server + postgres), CI, and .env.example (none exist; the service runs only via node dist/server.js)."

## User Scenarios & Testing *(mandatory)*

<!--
  These three concerns — observe, throttle, deploy — are independent slices. Each can ship,
  be tested, and deliver operational value on its own. Logging/metrics is P1 because the service
  is currently blind in production; rate limiting is P2 because it protects the surface; deploy
  artifacts are P3 because they make the first two reproducibly runnable.
-->

### User Story 1 - Operator can observe the running service (Priority: P1)

An operator (on-call engineer or self-hoster) runs the NovaFlow sync-server and needs to know what it
is doing: which requests arrived, how long they took, what failed, and the aggregate health of the
process. Today the server runs with its logger disabled and emits a few bare `console.log` lines, so a
production incident is debugged blind. After this story, every request emits a structured (JSON) log
line carrying a correlation/request id, the principal's workspace (never secrets), the route, status,
and latency; the same request id is returned to the caller; and a metrics surface exposes request
counts, latency distribution, error counts by code, and process health that a standard scraper can poll.

**Why this priority**: The constitution makes observability non-negotiable for shippable services
("structured logging with request ids, and a metrics surface"). Without it, no other operational work
(rate limiting, deploy) can be validated in production. It is the floor beneath the floor.

**Independent Test**: Boot the server, issue requests (a healthy one, a not-found, and a bad-input
one), and confirm each produces one structured JSON log line containing a request id and latency, that
the response carries the matching request id, and that polling the metrics endpoint returns parseable
counters/histograms that increment in response to traffic — all without any rate limiter or container.

**Acceptance Scenarios**:

1. **Given** the server is running, **When** any HTTP request is handled, **Then** exactly one
   structured JSON log line is emitted for that request containing a request id, the HTTP method,
   route, response status, and response latency in milliseconds.
2. **Given** a request arrives without a caller-supplied correlation header, **When** it is handled,
   **Then** the server generates a request id, attaches it to every log line for that request, and
   returns it to the caller in a response header.
3. **Given** a request arrives with a caller-supplied correlation/request-id header, **When** it is
   handled, **Then** the server reuses that id (rather than minting a new one) so traces can be
   correlated end to end.
4. **Given** a request causes an error, **When** the error handler maps it to the `{ error, meta }`
   envelope, **Then** the same request id present in the logs is also present in the response `meta`,
   so a user-reported id is findable in the logs.
5. **Given** the metrics endpoint, **When** an operator polls it, **Then** it returns a parseable
   metrics payload exposing at least: total HTTP requests (labelled by route, method, status class),
   request latency distribution, error count by machine-readable error code, and process health
   (uptime / memory).
6. **Given** a log line for a request from an authenticated principal, **When** it is inspected,
   **Then** it contains the workspace id for tenant attribution but contains no secrets, no auth
   tokens, and no full request bodies.

---

### User Story 2 - Service is protected by a baseline HTTP rate limiter (Priority: P2)

An operator wants the public-facing API to shed abusive or runaway traffic before it overwhelms the
process or the database. Today `RateLimitedError` (HTTP 429) exists in the shared kernel and the
`api-client` already maps the `RATE_LIMITED` code, but no HTTP limiter is wired anywhere — a single
client can hammer the API unbounded. After this story, requests are counted per caller within a time
window; once a configurable threshold is exceeded the server responds with the `RATE_LIMITED` 429
error envelope and a `Retry-After` hint, while staying under the limit returns standard rate-limit
headers so well-behaved clients can self-throttle.

**Why this priority**: The constitution requires that "unsafe and public surfaces require rate
limiting" and that the floor be in place "before being trusted beyond a single instance." It depends
on nothing but is lower priority than observability because you must be able to *see* throttling
before you can trust it.

**Independent Test**: Configure a low threshold, fire requests from one caller past the threshold
within the window, and confirm the first N succeed while the (N+1)th returns a 429 in the standard
`{ error: { code: "RATE_LIMITED" } }` envelope with a `Retry-After` header; confirm a different caller
is counted independently and is not throttled.

**Acceptance Scenarios**:

1. **Given** a configured per-caller request threshold within a time window, **When** a single caller
   stays at or below the threshold, **Then** all requests succeed and each response carries
   rate-limit headers indicating the limit, remaining count, and window reset.
2. **Given** the threshold has been exceeded by a caller within the window, **When** that caller sends
   another request, **Then** the server responds with HTTP 429 in the `{ error, meta }` envelope with
   the machine-readable code `RATE_LIMITED` (never a 500) and includes a `Retry-After` header.
3. **Given** two distinct callers, **When** one exceeds the threshold, **Then** the other caller's
   requests are unaffected (the limiter keys per caller, not globally).
4. **Given** the rate limiter is active, **When** the `/v1/health` liveness endpoint is polled by an
   orchestrator, **Then** health/liveness checks are exempt from (or generously bucketed by) the
   limiter so a deploy probe cannot be self-throttled.
5. **Given** a 429 is emitted, **When** the request log line is written, **Then** it records the
   throttle event so operators can see rate-limiting activity in the same observability surface from
   Story 1.

---

### User Story 3 - Service is reproducibly buildable, runnable, and gated (Priority: P3)

A new contributor or self-hoster wants to run NovaFlow without reverse-engineering the build. Today
there is no Dockerfile, no compose file, no `.env.example`, and no CI; the service runs only via a hand
-assembled `node dist/server.js` against a Postgres the operator must provision themselves. After this
story, a container image builds the sync-server, a compose stack brings up the server plus a Postgres
that runs the migrations, a documented `.env.example` enumerates every required and optional
configuration variable, and a CI pipeline runs the constitution's hard gate (typecheck, lint, build,
and the unit / integration / invariants Vitest projects) on every change.

**Why this priority**: Deploy/ops artifacts make Stories 1 and 2 reproducibly verifiable and make the
product self-hostable, but they ship value only once there is something worth deploying. They are the
"required before any real deployment" floor, last in the slice order.

**Independent Test**: From a clean checkout with no local toolchain assumptions, build the container
image, bring up the compose stack, and confirm the server becomes healthy (its health endpoint returns
ok) against a Postgres that has run migrations — using only values copied from `.env.example`; then run
the CI gate command and confirm it executes typecheck, lint, build, and all three Vitest projects.

**Acceptance Scenarios**:

1. **Given** a clean checkout, **When** the container image is built, **Then** the build succeeds and
   produces an image that starts the sync-server as its default command.
2. **Given** the compose stack, **When** it is brought up, **Then** it starts a Postgres service and
   the sync-server service, the database migrations are applied, and the server reports healthy via
   its health endpoint within a bounded startup time.
3. **Given** `.env.example`, **When** a self-hoster copies it to a real env file, **Then** it
   documents every variable the server reads (at minimum: database connection, listen port, CORS
   origins, log level, rate-limit threshold/window, and metrics exposure), with safe defaults and no
   real secrets committed.
4. **Given** a change is pushed, **When** CI runs, **Then** it executes the hard gate
   (`typecheck lint build` plus the Vitest `unit`, `integration`, and `invariants` projects) and fails
   the pipeline if any step fails.
5. **Given** the CI environment has no `TEST_DATABASE_URL`, **When** DB-backed integration/invariant
   tests run, **Then** they skip cleanly rather than fail (or CI provisions a Postgres so they
   execute) — the gate is never red merely because a database was absent.
6. **Given** the running container, **When** it receives a termination signal, **Then** it shuts down
   gracefully (stops accepting new connections, drains in-flight requests, closes the pool) within a
   bounded time so orchestrated rollouts do not drop requests.

---

### Edge Cases

- **Missing correlation header**: the server mints a fresh request id; it never errors for a missing
  id, and never trusts a client-supplied id long enough to use it as anything but a log/trace key.
- **Oversized or hostile correlation header**: a caller-supplied request id that is excessively long
  or contains control/injection characters is rejected or sanitised before being logged, so it cannot
  forge or pollute log lines (no log injection).
- **Logging must not become a failure mode**: if structured logging or metrics recording throws or the
  sink is slow, request handling still completes — observability degrades, the request does not.
- **Anonymous (principal-less) callers and rate limiting**: requests with no resolvable principal are
  still rate-limited (keyed by network identity) so an unauthenticated flood is bounded.
- **Single-instance counter scope**: the baseline limiter counts per process; running multiple
  instances behind a load balancer multiplies the effective limit. This is an explicitly accepted
  limitation of the baseline; a distributed/shared store is a named follow-up, not part of this epic.
- **Clock/window boundaries**: a burst straddling a window reset must not let a caller double its quota
  in a way that defeats the limit's intent (the window accounting is consistent at the boundary).
- **Metrics surface exposure**: the metrics endpoint must not leak per-tenant secrets or
  individually-identifying payloads; it exposes aggregate counters/histograms only.
- **Migrations on compose startup**: if the database is not yet accepting connections when the server
  starts, the server retries/waits rather than crash-looping; if a migration fails, startup fails loudly
  with a clear error rather than serving against a half-migrated schema.
- **`.env.example` drift**: a configuration variable the server reads but that is absent from
  `.env.example` is a defect this epic's verification must catch.

## Requirements *(mandatory)*

### Functional Requirements

**Structured logging & request correlation**

- **FR-001**: The system MUST emit structured, machine-parseable (JSON) logs for the sync-server in
  place of the disabled logger and ad-hoc `console.log`.
- **FR-002**: The system MUST assign every inbound HTTP request a request/correlation id, reusing a
  caller-supplied correlation header when present and minting one otherwise.
- **FR-003**: The system MUST emit exactly one request-completion log line per request containing at
  least: request id, HTTP method, route, response status code, and response latency in milliseconds.
- **FR-004**: The system MUST return the request id to the caller in a response header and MUST include
  the same request id in the `meta` of any `{ error, meta }` error envelope.
- **FR-005**: The system MUST include the principal's workspace id (when a principal is resolved) on
  request log lines for tenant attribution, and MUST NOT log secrets, auth tokens/headers, or full
  request/response bodies.
- **FR-006**: The logging configuration (e.g. log level) MUST be controllable via environment
  configuration without code changes.
- **FR-007**: Logging and metrics recording MUST NOT cause a request to fail: a logging/metrics error
  is swallowed or degraded, and the request still completes.
- **FR-008**: The system MUST sanitise or bound any caller-supplied correlation id before logging it to
  prevent log injection or unbounded log fields.

**Metrics surface**

- **FR-009**: The system MUST expose a metrics endpoint returning a payload in a format a standard
  scraper can consume.
- **FR-010**: The metrics surface MUST expose, at minimum: total HTTP request count labelled by route,
  method, and status class; request latency distribution; error count by machine-readable error code;
  and process health signals (uptime and memory).
- **FR-011**: The metrics endpoint MUST expose only aggregate metrics and MUST NOT leak per-tenant
  secrets or individually-identifying request payloads.
- **FR-012**: Exposure of the metrics endpoint MUST be configurable (e.g. enable/disable and/or bind),
  so a deployment can restrict who can scrape it.

**HTTP rate limiting**

- **FR-013**: The system MUST enforce a baseline per-caller HTTP rate limit across the API, counting
  requests within a configurable time window against a configurable threshold.
- **FR-014**: The system MUST key the rate limit per caller — by resolved principal where available and
  by network identity for principal-less/anonymous callers — so one caller cannot throttle another.
- **FR-015**: When a caller exceeds the threshold the system MUST respond with HTTP 429 using the
  existing `{ error, meta }` envelope and the `RATE_LIMITED` machine-readable code, never a 500.
- **FR-016**: The system MUST include a `Retry-After` indication on a 429 response and MUST include
  standard rate-limit headers (limit, remaining, reset) on responses so clients can self-throttle.
- **FR-017**: The threshold, window, and any per-route overrides MUST be configurable via environment
  configuration, with a safe default that does not impede normal interactive use.
- **FR-018**: Liveness/health probes MUST be exempt from, or generously bucketed by, the limiter so a
  deploy/orchestrator probe cannot be self-throttled.
- **FR-019**: Throttle (429) events MUST be visible in the observability surface (logged and counted in
  metrics).
- **FR-020**: The system MUST document, as a known limitation, that the baseline limiter is
  per-process; a distributed/shared-store limiter (e.g. Redis) is an explicit out-of-scope follow-up.

**Deploy / ops artifacts**

- **FR-021**: The repository MUST include a container build definition (Dockerfile) that builds and runs
  the sync-server as its default command.
- **FR-022**: The repository MUST include a compose definition that brings up the sync-server together
  with a PostgreSQL service and applies the database migrations on startup.
- **FR-023**: The compose-started sync-server MUST wait for / tolerate a not-yet-ready database (retry
  rather than crash-loop) and MUST fail loudly if a migration fails rather than serve a half-migrated
  schema.
- **FR-024**: The repository MUST include a `.env.example` enumerating every configuration variable the
  server reads (at minimum: database connection, listen port, CORS origins, log level, rate-limit
  threshold/window, and metrics exposure) with safe defaults and no real secrets.
- **FR-025**: The repository MUST include a CI pipeline that runs the constitution's hard gate on every
  change: `typecheck`, `lint`, `build`, and the Vitest `unit`, `integration`, and `invariants`
  projects.
- **FR-026**: CI MUST handle DB-backed tests deterministically: either provision a Postgres so they run
  or let them skip cleanly when `TEST_DATABASE_URL` is unset, so the gate is never red merely for a
  missing database.
- **FR-027**: The running service MUST shut down gracefully on a termination signal — stop accepting new
  connections, drain in-flight requests, and close the database pool within a bounded time.
- **FR-028**: All new configuration MUST be read through the application's configuration boundary
  (validated env), consistent with the existing principal/CORS configuration approach, so deploy
  artifacts and code stay in sync.

## Key Entities *(include if feature involves data)*

> This epic is operational; it adds cross-cutting request/process instrumentation rather than new graph
> node/edge types. The graph model is unchanged. The relevant entities are operational records and
> their relationship to the existing graph tenancy model.

- **Request context (operational, per-request)**: the correlation/request id, the resolved principal's
  workspace id (for tenant attribution), method, route, status, and latency. It is the unit a log line
  describes and a metric is labelled by. It carries `workspace_id` for attribution but is never a graph
  node and never leaks across tenants in the metrics surface (aggregate-only).
- **Rate-limit bucket (operational, per-caller, per-window)**: a counter keyed by caller identity
  (principal account/workspace where available, else network identity) over a time window. In this
  baseline it is in-process and ephemeral; durability/sharing is a named follow-up. It maps directly to
  the existing `RateLimitedError` / `RATE_LIMITED` code so a 429 surfaces through the standard envelope.
- **Metric series (operational, aggregate)**: counters and histograms (request totals by
  route/method/status, latency distribution, error count by code, process health) — aggregate only, no
  per-node or per-subject identifiers.
- **Deployment configuration**: the validated set of environment variables (DB connection, port, CORS,
  log level, rate-limit threshold/window, metrics exposure) that is the single source of truth shared
  by `.env.example`, the container/compose artifacts, and the application config boundary.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of handled HTTP requests produce exactly one structured completion log line
  carrying a request id and a latency measurement.
- **SC-002**: For any request, the request id present in the server logs is also retrievable by the
  caller (response header) and present in any error-response `meta`, enabling end-to-end correlation in
  100% of error cases.
- **SC-003**: An operator can answer "how many requests, at what latency, with how many errors by
  code, right now" purely by polling the metrics endpoint — no code change or log grepping required.
- **SC-004**: With a configured threshold, a single caller exceeding it receives a 429 in the standard
  envelope with the `RATE_LIMITED` code and a `Retry-After` header on 100% of over-limit requests,
  while a second caller below the threshold is never throttled.
- **SC-005**: A new contributor can go from a clean checkout to a healthy, migrated, running service
  using only the container/compose artifacts and values copied from `.env.example`, with no manual
  database provisioning or build reverse-engineering.
- **SC-006**: `.env.example` lists every variable the server reads; an audit finds zero variables read
  by the server that are absent from `.env.example`.
- **SC-007**: CI runs the full hard gate (typecheck, lint, build, unit, integration, invariants) on
  every change and blocks merge on any failure, with DB-backed tests skipping cleanly (or running
  against a provisioned Postgres) so the gate is never red merely for an absent database.
- **SC-008**: On a termination signal the running service stops accepting new connections and drains
  in-flight requests with zero dropped in-flight responses within the bounded shutdown window.
- **SC-009**: No secret, auth token, or full request body appears in any log line or metric, and the
  metrics surface exposes aggregate data only (verified by inspection of emitted output).

## Assumptions

- **Logging/metrics stack**: structured logging uses the framework's first-party JSON logger (pino, as
  named in the gap analysis), and the metrics surface is a Prometheus-style text endpoint, since that
  is the de-facto standard for a self-hostable Node service. Exact library choices are an implementation
  (plan-stage) decision.
- **Baseline limiter is per-instance**: the rate limiter counts in-process (e.g. via
  `@fastify/rate-limit`). A distributed/shared-store limiter for horizontal scaling is explicitly out of
  scope for this epic and recorded as a follow-up, per the gap analysis note that per-instance defeats
  horizontal scaling.
- **Reuse of existing error machinery**: the 429 path reuses the already-defined `RateLimitedError` /
  `RATE_LIMITED` code and the existing `{ error, meta }` envelope and error handler; no new error
  envelope shape is introduced.
- **Configuration boundary already exists in spirit**: new config follows the same env-driven pattern
  the server already uses for CORS origins and the dev principal headers; this epic does not introduce a
  new config framework, only validated variables.
- **Auth is still the dev header stand-in**: this epic does not change authentication; the rate-limit
  caller key uses whatever principal is currently resolved (today the header stand-in) plus network
  identity for anonymous callers, and remains correct when real auth lands behind the same resolution
  point.
- **Metrics endpoint path and protection**: the metrics endpoint lives under a stable path and its
  exposure is configurable; restricting scraper access at the network/ingress layer is the deployment's
  responsibility and out of scope for the application beyond the enable/disable toggle.
- **CI provider**: CI is expressed as a GitHub Actions workflow (the repo is a Git repository and the
  team uses `gh`), but the gate commands are provider-agnostic and reusable.
- **Single safety invariant for the trust spine**: the named invariant this epic proves is that **a 429
  rate-limit response always carries the `RATE_LIMITED` machine-readable code in the standard envelope
  and never returns a 500 for over-limit traffic, and that observability never alters request outcomes**
  (logging/metrics failures do not change a response). Tenant isolation (no cross-workspace data in
  logs/metrics) is asserted as a supporting invariant.
- **Out of scope**: distributed rate-limit store, OpenTelemetry distributed tracing/exporters, log
  shipping/aggregation infrastructure, Kubernetes/Helm manifests, alerting/dashboards, and durable
  conflict/notification stores (separate epics).
