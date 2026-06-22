# Feature Specification: API Platform — Fastify sync-server, error envelope, request context & idempotency

**Feature Branch**: `003-api-platform`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Stand up the NovaFlow HTTP platform: a Fastify `sync-server` app factory that every route will mount on. Resolve a request principal behind one swappable function (dev `x-account-id`/`x-workspace-id`/`x-role` header stand-in), map every error to the `{ data, meta }` / `{ error, meta }` envelope with machine-readable codes (never a 500 for bad input), and enforce exactly-once for unsafe writes via an `Idempotency-Key` claim-first middleware. PRD §3, Constitution Articles II, VI, IX."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's domain packages (graph-core, crdt-core, novaql, shared-kernel) already exist, but there is
  no HTTP surface to reach them. This feature is the platform seam: a single `buildApp` factory that wires
  request context, the error→envelope contract, and idempotency — the cross-cutting machinery every later
  route (007 graph/CRDT/NovaQL routes, connectors, webhooks) inherits without re-implementing. It ships a
  health probe as its one concrete route; everything else mounts on top of it later.
-->

### User Story 1 - Every response speaks the envelope, errors included (Priority: P1)

Any client of NovaFlow — the web SPA, the mobile shell, an internal service, a connector — must be able to
call the HTTP API and get a single, predictable response shape: `{ data, meta }` on success, `{ error, meta }`
with a machine-readable `error.code` on failure. A bad request must never surface as a raw framework 500;
domain errors must carry their own HTTP status and code so the client can map them to typed errors and render
a banner instead of blank-screening.

**Why this priority**: This is the platform contract (Constitution Article IX). Without one envelope and one
error mapping, every later route would invent its own response shape and the client could not reliably unwrap
`.data` or map `{ error: { code } }` to typed errors. It is a hard dependency of every route mounted on the
app and ships first.

**Independent Test**: Build the app with `buildApp()`, hit `GET /v1/health` and confirm a `{ data, meta }`
body; throw a `DomainError` from a test route and confirm the response is that error's HTTP status plus the
`{ error, meta }` envelope with its `code`; hit an unknown route and confirm a `404` `NOT_FOUND` envelope.

**Acceptance Scenarios**:

1. **Given** the built app, **When** a client requests `GET /v1/health`, **Then** the response is `200` with
   body `{ data: { status: 'ok' }, meta: {} }` (the success envelope).
2. **Given** a route that throws a `NotFoundError('gone', { id: 'x' })`, **When** it is called, **Then** the
   response is `404` with body `{ error: { code: 'NOT_FOUND', message: 'gone', details: { id: 'x' } }, meta: {} }`
   — the domain error's own `httpStatus` and `code`, not a generic 500.
3. **Given** a request to a route that does not exist, **When** it is called, **Then** the response is `404`
   with `error.code` `NOT_FOUND` in the envelope, not the framework's default not-found body.
4. **Given** a handler whose input fails Fastify schema validation, **When** it is called, **Then** the
   response is `422` with `error.code` `VALIDATION_FAILED` and the `details.validation` payload — never a 500.
5. **Given** an unexpected (non-domain, non-validation) error in a handler, **When** it is thrown, **Then**
   the error is logged server-side and the client receives a generic `500` `{ error: { code: 'INTERNAL',
   message: 'Internal server error' }, meta: {} }` that leaks no internals.

---

### User Story 2 - Exactly-once for unsafe writes via Idempotency-Key (Priority: P1)

A client that retries a `POST` after a timeout, a flaky network, or an offline-queue replay must never cause
the effect to run twice. When the client supplies an `Idempotency-Key` header, a replay must produce exactly
one server effect and return the response of the first, successful attempt; a still-in-progress duplicate must
be told the request is in flight rather than racing a second execution.

**Why this priority**: Exactly-once on unsafe writes is Constitution Article VI and the named safety invariant
of this feature. The offline-first client (api-client's OfflineQueue) and future connectors/webhooks all rely
on it to replay safely. It is P1 and ships with the platform because no write route can be trusted without it.

**Independent Test**: Build the app over a test pool, register a `POST /effect` handler that increments a
counter, and inject the same `POST` twice with the same `Idempotency-Key`: assert the counter is `1`, both
responses are equal, and the replay carries `idempotent-replay: true`. Inject two distinct keys and assert the
counter is `2`.

**Acceptance Scenarios**:

1. **Given** a `POST /effect` with `Idempotency-Key: k1` that increments a counter, **When** it is called and
   then called again with the same key, **Then** the effect runs exactly once (counter `= 1`), the second
   response equals the first, and the second carries header `idempotent-replay: true`.
2. **Given** two `POST` requests with distinct keys `k1` and `k2`, **When** both are called, **Then** the
   effect runs once per key (counter `= 2`) — distinct keys are independent.
3. **Given** a first request that has claimed a key but has not yet finished (status still in-flight), **When**
   a concurrent duplicate with the same key arrives, **Then** the duplicate receives `409` with
   `error.code` `CONFLICT`, message "Request already in progress", and header `idempotent-replay: in-progress`
   — it does not run the effect.
4. **Given** a claimed request whose handler responds with a non-2xx status, **When** it finishes, **Then**
   the claim row is released (deleted) so the client may retry the same key cleanly.
5. **Given** a `POST` with no `Idempotency-Key` header, or any non-`POST` method, **When** it is called,
   **Then** the idempotency middleware is a no-op and the handler runs normally.

---

### Edge Cases

- **Idempotency-Key supplied as a repeated header** (array value): the first value is used as the key; the
  request is not rejected.
- **No principal on an idempotent POST**: the claim is scoped to `workspace_id = 'global'` so the key namespace
  still functions without a resolved principal (dev/anon path), while authenticated writes are scoped to the
  caller's `workspaceId`.
- **Replay of a finalized request**: returns the exact cached status and JSON body of the original 2xx, with
  `idempotent-replay: true` — the cached payload is replayed verbatim, not recomputed.
- **Unknown route under any method**: yields the `404` `NOT_FOUND` envelope via the not-found handler, never a
  bare framework response.
- **Framework error carrying a `statusCode < 500`** (e.g. a thrown HTTP-shaped error): mapped to that status
  with a generic `REQUEST_ERROR` code rather than leaking it as a 500.
- **App built without a pool** (`buildApp()` with no `deps.pool`): the error handler and `/v1/health` still
  work; idempotency (which needs the database) is simply not registered — useful for envelope/health unit
  tests that need no database.
- **DomainError subtype without `details`**: the envelope omits the `details` key rather than emitting
  `details: undefined`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a `buildApp(deps)` factory that returns a configured Fastify instance
  every route will mount on, wiring request context (principal), the error→envelope mapping, idempotency (when
  a pool is supplied), and a `GET /v1/health` probe.
- **FR-002**: The system MUST resolve a request `principal` on every request from the dev/test header stand-in
  `x-account-id` / `x-workspace-id` / `x-role`, producing `{ accountId, workspaceId, role }` (role defaulting
  to `'member'`) when both account and workspace headers are present, and `null` otherwise.
- **FR-003**: Principal resolution MUST be the single swappable seam for authentication — the header logic is
  isolated in one place (the `onRequest` hook / `context.ts`) so real WebAuthn/SSO (PRD §11) can replace it
  without changing any downstream route, satisfying the constitution's "dev header stand-in behind one
  function" requirement.
- **FR-004**: The system MUST decorate every request with `principal: Principal | null` and
  `idempotencyKey: string | null` so handlers and middleware can read tenancy and idempotency context off the
  request in a typed way.
- **FR-005**: `GET /v1/health` MUST return `200` with the success envelope `{ data: { status: 'ok' }, meta: {} }`
  and require no database, so it works as a liveness probe even when no pool is configured.
- **FR-006**: The error handler MUST map any thrown `DomainError` to its own `httpStatus` and emit the
  `{ error, meta }` envelope carrying the error's `code`, `message`, and (when present) `details`.
- **FR-007**: The error handler MUST map a Fastify validation failure to `422` with `error.code`
  `VALIDATION_FAILED` and the framework's `validation` payload under `details.validation` — never a 500 for
  bad input (Article IX).
- **FR-008**: The error handler MUST map a non-domain framework error whose `statusCode` is a defined value
  below 500 to that status with `error.code` `REQUEST_ERROR`, rather than escalating it to a 500.
- **FR-009**: The error handler MUST map any remaining/unexpected error to a generic `500`
  `{ error: { code: 'INTERNAL', message: 'Internal server error' }, meta: {} }`, logging the original error
  server-side and leaking no internal details to the client.
- **FR-010**: The system MUST register a not-found handler that returns `404` with `error.code` `NOT_FOUND`
  in the envelope for any unmatched route.
- **FR-011**: For `POST` requests carrying an `Idempotency-Key` header, the system MUST perform a claim-first
  insert into `idempotency_keys` (`workspace_id`, `key`, `status` in-flight) using
  `ON CONFLICT (workspace_id, key) DO NOTHING`, so exactly one request wins the claim per `(workspace_id, key)`.
- **FR-012**: A request that wins the claim MUST proceed to its handler with `req.idempotencyKey` set; on a
  `2xx` response the claim row MUST be finalized with the response status and JSON body; on a non-2xx response
  the claim row MUST be released (deleted) so the key can be retried.
- **FR-013**: A duplicate request that LOSES the claim MUST, if the prior request finalized successfully
  (stored status `>= 200`), replay the cached status and body verbatim with header `idempotent-replay: true`,
  and MUST NOT run the handler effect.
- **FR-014**: A duplicate request that loses the claim while the prior request is still in-flight MUST receive
  `409` `{ error: { code: 'CONFLICT', message: 'Request already in progress' }, meta: {} }` with header
  `idempotent-replay: in-progress`, and MUST NOT run the handler effect.
- **FR-015**: The idempotency middleware MUST be a no-op for non-`POST` methods and for requests with no
  `Idempotency-Key`, and MUST scope the key namespace by the caller's `workspaceId` (falling back to `'global'`
  when no principal is resolved).
- **FR-016**: The `idempotency_keys` table MUST exist via a versioned migration (`0003_idempotency`) as a
  mutable (NOT append-only) table keyed by `(workspace_id, key)`, registered in the migration list and the
  schema's `TABLES` / `TRUNCATE_ORDER` so test database reset truncates it.
- **FR-017**: All routes MUST be versioned under `/v1` (the health route is `GET /v1/health`).

### Key Entities *(include if feature involves data)*

- **Principal**: the resolved caller context for a request — `accountId`, `workspaceId`, `role` (strings).
  Resolved from headers as a dev/test stand-in; `null` when account/workspace headers are absent. Carries the
  `workspaceId` that scopes idempotency claims (Article II tenancy).
- **Response envelope**: the universal API shape. Success is `{ data, meta }` (`envelope(data)`); failure is
  `{ error: { code, message, details? }, meta }` (`errorEnvelope(code, message, details?)`) — both from
  `@novaflow/shared-kernel`. `meta` is an open record, default `{}`.
- **DomainError**: the shared-kernel error taxonomy whose subtypes each carry a machine-readable `code`
  (`NOT_FOUND`, `VALIDATION_FAILED`, `CONFLICT`, `UNAUTHORIZED`, `FORBIDDEN`, …) and an `httpStatus`. The
  platform error handler maps these to the envelope; presentation never invents status codes.
- **idempotency_keys** (table): one row per `(workspace_id, key)` — `status` (`0` = in-flight, else the stored
  HTTP status), `response` (jsonb cached body), `created` (timestamptz). Mutable, not append-only. The claim
  row that enforces exactly-once.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of platform responses — success, domain error, validation error, not-found, and unexpected
  error — are one of the two envelope shapes (`{ data, meta }` / `{ error, meta }`); no response is a raw
  framework body.
- **SC-002**: 0% of bad-input requests (schema validation failures, unknown routes, domain errors) return a
  500; each returns its correct typed status (`422` / `404` / the domain `httpStatus`).
- **SC-003**: A `POST` replayed with the same `Idempotency-Key` runs the effect exactly once and returns a
  response byte-identical to the first attempt, in 100% of replay cases (proven by the named invariant test).
- **SC-004**: Two `POST` requests with distinct `Idempotency-Key`s each run the effect exactly once (no
  cross-key interference).
- **SC-005**: A concurrent duplicate of an in-flight idempotent `POST` receives `409` `CONFLICT` and runs the
  effect zero times.
- **SC-006**: The authentication seam is a single function — swapping principal resolution requires touching
  exactly one place (`context.ts` / the `onRequest` hook) and no route code.
- **SC-007**: The full suite is green: the feature lands with the repository at 80 tests passing, including the
  EXACTLY-ONCE idempotency invariant.

## Assumptions

- The dev header stand-in (`x-account-id` / `x-workspace-id` / `x-role`) is for development and tests only;
  real WebAuthn/passkeys + SAML/OIDC/SCIM (PRD §11) are deferred and will replace principal resolution behind
  the same seam without touching routes (constitution Security requirements).
- This feature ships only `GET /v1/health` as a concrete route; the graph / CRDT / NovaQL routes mount on this
  app in a later feature (007) and are out of scope here.
- Idempotency persistence uses the existing PostgreSQL pool via raw `pg`; the claim/finalize/release lifecycle
  lives in a single Postgres table (`idempotency_keys`), durable and shared across instances (no in-memory map).
- DB-backed tests (the idempotency invariant, app-over-pool tests) skip cleanly when `TEST_DATABASE_URL` is
  unset, via `@novaflow/database/testing` (`hasTestDb`, `createTestPool`, `applyMigrations`, `resetDatabase`).
- Rate limiting, abuse controls, structured request-id logging, and a metrics surface for public/unsafe
  surfaces are deferred to later features (the platform here runs with `logger: false`); this feature
  establishes the envelope, context, and idempotency seams those features build on.
- The success and error envelope helpers (`envelope`, `errorEnvelope`) and the `DomainError` taxonomy
  (`isDomainError`) already exist in `@novaflow/shared-kernel` (feature 002) and are reused unchanged.
- Safety invariant guarding this feature: **EXACTLY-ONCE** — a replayed idempotent `POST` runs the effect once
  and returns the cached response; distinct keys each run once — proven by a named invariant test (constitution
  Article VI; also exercises Articles II tenancy-scoped keys and IX envelope discipline).
