# Feature Specification: API Client — Typed Transport, Auth/Refresh Bridge & Offline Queue

**Feature Branch**: `021-api-client`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "@novaflow/api-client — the shared client foundation reused by web + mobile over the existing sync-server REST/CRDT API. Typed transport (FetchTransport) + a programmable fake for tests; a typed NovaFlowClient over every route that unwraps `{ data }` and maps `{ error: { code } }` to a typed ApiError (401 → exactly one refresh + retry, never a loop); an auth/refresh bridge with single-flighted refresh; an offline mutation queue that dedups on enqueue and replays to exactly one server effect. Frontend Articles 1, 2, 4."

## User Scenarios & Testing *(mandatory)*

<!--
  The NovaFlow backend (sync-server + 13 packages) is built and green on `main`, but there is no client
  surface yet. Web and mobile both need ONE framework-agnostic library that knows how to talk to the
  sync-server's `{ data, meta }` / `{ error: { code } }` REST + CRDT API: how to stamp the active
  principal, unwrap the envelope, map error codes to typed errors, refresh a stale session exactly once,
  and queue unsafe writes made offline so they replay to exactly one server effect. This package is that
  foundation — pure TypeScript in the node/browser/RN runtimes, no React, no DOM — reused unchanged by
  every downstream client epic (web foundation, web surfaces, mobile). It implements frontend
  constitution Articles 1 (envelope discipline), 2 (auth display-only + REFRESH-ONCE), and 4
  (offline-first idempotent writes).
-->

### User Story 1 - Call any sync-server route through a typed, envelope-aware client (Priority: P1)

A client developer (building the web app, the mobile app, or a test) needs to call the sync-server's REST
and CRDT routes without re-implementing URL building, header stamping, JSON parsing, envelope unwrapping,
or error mapping in every call site. Today there is no client at all; every consumer would otherwise hand-
roll `fetch`, repeat the `{ data, meta }` unwrap, and re-derive error handling — duplicated per platform,
in violation of the shared-core principle.

**Why this priority**: This is the foundation the entire frontend stands on (roadmap row 021, depends 007/
009). Every other client epic — web foundation, web surfaces, mobile — consumes this typed client. Without
it there is no consistent way to read `.data`, no typed error to branch on, and no single place to stamp
the active workspace. It is a hard blocker, not a nicety.

**Independent Test**: Construct a `NovaFlowClient` with a fake transport that returns a `{ data, meta }`
envelope, call a typed method (e.g. `getNode`), and confirm the returned value is the unwrapped `.data`,
the request URL was built from the base URL + path, and the auth headers were stamped — then point the
SAME client at a real `node:http` server over a socket and confirm the identical behavior end-to-end.

**Acceptance Scenarios**:

1. **Given** a client over a transport that returns `{ data: node, meta: {} }` with a 200, **When** the
   caller invokes `getNode(id)`, **Then** the method resolves to the unwrapped `node` (not the envelope)
   and the request URL is `baseUrl + /v1/nodes/<id>`.
2. **Given** a signed-in principal `{ accountId, workspaceId, role }`, **When** any request is sent, **Then**
   the request carries `x-account-id`, `x-workspace-id`, and `x-role` headers (and an `Authorization:
   Bearer` header when a token is present), so the active workspace is explicit on every call.
3. **Given** an unsafe write (`POST /v1/nodes`), **When** `createNode` is called, **Then** the request
   carries a generated `Idempotency-Key` header and a JSON body with `content-type: application/json`.
4. **Given** the server returns a `{ error: { code: 'NOT_FOUND', message } }` envelope with a 404, **When**
   the caller awaits the method, **Then** it rejects with an `ApiError` whose `code` is `NOT_FOUND` and
   `status` is `404` — never a raw envelope or a bare fetch rejection.
5. **Given** the server returns a `PARSE_ERROR` envelope with `details: { line, column }` for a bad NovaQL
   query, **When** the caller catches the error, **Then** `error.position` exposes `{ line, column }`
   (1-based) so the UI can point at the offending character — never a 500.
6. **Given** a 204 No Content or an empty body on a 2xx, **When** the method resolves, **Then** it returns
   `undefined` data without throwing.
7. **Given** the transport rejects (DNS failure, offline, connection reset), **When** the caller awaits,
   **Then** it rejects with an `ApiError` of code `NETWORK_ERROR` (status `0`), not the raw throw.

---

### User Story 2 - Recover from a stale session with exactly one refresh + retry (Priority: P1)

A client whose session token has gone stale must transparently refresh its credentials and retry the
failed request once — without the user noticing, and without a burst of in-flight requests melting the auth
endpoint or trapping the UI in an infinite refresh loop. Auth on the client is display-only: the decoded
role only gates UI affordances; the server is the sole authority.

**Why this priority**: REFRESH-ONCE is one of the two named safety invariants of this feature and a direct
frontend-constitution Article 2 requirement. A naive client either gives up on the first 401 (logging the
user out spuriously) or loops forever (a refresh storm). Getting this exactly right — one refresh, one
retry, never more — is what makes the whole client trustworthy under token rotation. P1 because every
authenticated call depends on it.

**Independent Test**: Drive a client through a transport that returns 401 on the first call and 200 on the
second, with an auth provider that mints fresh credentials on `refresh()`; confirm exactly one refresh
happened, exactly one retry was sent, the retry carried the rotated bearer token, and the call resolved.
Then make the transport return 401 forever and confirm it refreshes once, retries once, and then throws —
no loop.

**Acceptance Scenarios**:

1. **Given** the first request returns 401 and the refresh succeeds, **When** the caller awaits, **Then**
   exactly one refresh and exactly one retry occur, the retry carries the fresh credentials (rotated bearer
   token), and the call resolves with the retried response.
2. **Given** every request returns 401 and refresh keeps succeeding, **When** the caller awaits, **Then**
   the client refreshes exactly once and retries exactly once, then throws `ApiError(UNAUTHORIZED)` — it
   does NOT loop or refresh repeatedly.
3. **Given** a 401 but no way to obtain fresh credentials (refresh resolves `false`/no `onRefresh`), **When**
   the caller awaits, **Then** the client makes one refresh attempt, sends no retry, and throws
   `UNAUTHORIZED`.
4. **Given** several requests hit a 401 concurrently, **When** they each call `refresh()`, **Then** they
   share a single in-flight refresh (single-flight) — one refresh call, not one per request — so a burst
   cannot trigger a refresh storm.
5. **Given** a 401-then-success where `refresh()` mints fresh credentials with a new bearer token, **When**
   the bridge retries, **Then** the retry request carries the refreshed `Authorization: Bearer` header
   (the rotated token) rather than the stale credentials.

---

### User Story 3 - Make unsafe writes offline and replay them exactly once (Priority: P1)

A client member edits the graph while offline (creates a node, links an edge, commits a CRDT op). Those
unsafe writes must be persisted locally and replayed on reconnect — and crucially, each must produce
EXACTLY ONE server effect, even if the same intent is enqueued twice, the app restarts mid-queue, or the
write already landed server-side but the client never saw the 2xx (a dropped ack).

**Why this priority**: IDEMPOTENT-REPLAY is the second named safety invariant and frontend-constitution
Article 4. Offline-first is a core NovaFlow promise; a queue that double-applies on reconnect would corrupt
the graph (duplicate tasks, duplicate edges). The exactly-once guarantee — natural key doubling as the
`Idempotency-Key` so the server dedups the replay — is the offline-first trust anchor. P1 because the
mobile epic and the web app both depend on it.

**Independent Test**: Enqueue a `createNode` mutation under a natural key, flush against a fake server that
applies one effect per `Idempotency-Key` but drops the first ack; confirm the first flush retains the
mutation (no ack seen) and the second flush replays under the same key, the server dedups, the queue
drains, and the server recorded exactly ONE effect. Separately, enqueue the same key twice and confirm the
second enqueue is a no-op, and confirm dedup survives a fresh queue over the same store (restart).

**Acceptance Scenarios**:

1. **Given** a mutation enqueued under key `k1`, **When** the same logical mutation is enqueued again under
   `k1`, **Then** the second enqueue is a no-op (returns `false`) and the queue size stays 1 — dedup on
   enqueue.
2. **Given** a queued write whose first flush commits server-side but the ack is dropped, **When** the
   queue flushes a second time, **Then** the write replays with the same `Idempotency-Key`, the server
   dedups it, the queue drains, and exactly ONE server effect was recorded across both flushes.
3. **Given** a queue persisted to a key-value store, **When** a fresh queue is constructed over the same
   store after a restart and the same key is enqueued, **Then** the enqueue is a no-op and the pending item
   is still present — dedup holds across restart.
4. **Given** a queued write that the server permanently rejects (e.g. `VALIDATION_FAILED`), **When** the
   queue flushes, **Then** the mutation is dropped (not retained forever) and reported in the
   `FlushResult.dropped` list — a poison mutation never wedges the queue.
5. **Given** a transient failure (`NETWORK_ERROR`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `INTERNAL`, in-flight
   idempotency `CONFLICT`), **When** the queue flushes, **Then** the mutation is retained for the next
   flush rather than dropped.
6. **Given** a flush already in progress, **When** a concurrent flush is invoked, **Then** the concurrent
   flush is a no-op (re-entrancy guard), so the queue cannot double-send during overlap.

---

### Edge Cases

- **Empty / 204 response body**: a 2xx with no body or a 204 resolves to `undefined` data without throwing
  (US1-6).
- **Unknown error code from the server**: an `{ error: { code } }` whose code is not in the known set maps
  to `INTERNAL` rather than crashing the mapper.
- **Idempotency-Key generated once per logical request**: the key is generated before the request loop, so
  a 401 refresh-retry reuses the SAME key — the retry stays exactly-once and never becomes a second effect.
- **Caller-supplied idempotency key**: an unsafe write method (`createNode` / `createEdge` / `commitOp`)
  accepts an optional `{ idempotencyKey }` so the offline queue can replay under the natural key; absent it,
  the client mints one per POST.
- **No platform `fetch`**: constructing a `FetchTransport` where no global `fetch` exists throws a clear
  error at construction (pass one explicitly) rather than failing cryptically per request.
- **Browser `fetch` invocation**: `fetch` is bound to `globalThis` so a real browser does not throw
  "Illegal invocation" when called off the transport instance.
- **No `crypto.randomUUID`**: the id generator falls back to a deterministic-ish local id so the client
  stays robust in environments without `crypto.randomUUID`.
- **Stable replay order**: pending mutations replay oldest-first (then by key) so reconnect order is
  deterministic.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The package MUST expose a `Transport` port (`send(HttpRequest) → Promise<HttpResponse>`) and a
  production `FetchTransport` adapter over the platform `fetch` (browser + React Native), so the client is
  fully testable with a fake transport and has no hard dependency on a network or DOM.
- **FR-002**: The `FetchTransport` MUST resolve with the HTTP response even for 4xx/5xx (status + parsed
  JSON body + lower-cased headers), and MUST only reject on a genuine transport failure (DNS/offline/
  reset), which the client maps to `NETWORK_ERROR`.
- **FR-003**: The package MUST expose a typed `NovaFlowClient` with methods over the sync-server REST/CRDT
  routes — health (`health`), nodes (`createNode`/`getNode`/`updateNode`/`deleteNode`/`impact`), edges
  (`createEdge`), NovaQL (`query`), and CRDT docs/ops/history/restore
  (`loadDoc`/`commitOp`/`listOps`/`history`/`docAt`/`restore`) — that each return the unwrapped `.data`
  (frontend Article 1).
- **FR-004**: Every successful 2xx response MUST be unwrapped to its `.data`; a 204 or empty body MUST
  resolve to `undefined` data without throwing.
- **FR-005**: Every `{ error: { code, message, details } }` envelope MUST be mapped to a typed `ApiError`
  carrying `code` (a machine-readable `ApiErrorCode`), `message`, `status`, and optional `details`; an
  unknown code MUST map to `INTERNAL`; a transport failure MUST map to `NETWORK_ERROR` (status 0).
- **FR-006**: An `ApiError` for a parser failure MUST expose a 1-based `position` `{ line, column }` from
  `details` so the UI can point at the offending character (NovaQL never 500s — it returns `PARSE_ERROR`).
- **FR-007**: The client MUST read the active principal from an injected `AuthProvider` and stamp it onto
  every request as `x-account-id` / `x-workspace-id` / `x-role` headers (plus `Authorization: Bearer
  <token>` when a token is present), making the active workspace explicit on every call.
- **FR-008**: On a 401, the client MUST call `AuthProvider.refresh()` exactly once and, if it yields usable
  credentials, retry the request exactly once with the fresh credentials; a persistent 401 MUST throw after
  that single retry — never a refresh storm and never an infinite loop (REFRESH-ONCE).
- **FR-009**: The `Idempotency-Key` for an unsafe POST MUST be generated ONCE per logical request (before
  the refresh-retry loop) so the refresh-retry reuses the same key and stays exactly-once.
- **FR-010**: The package MUST provide a `MemoryAuthProvider` whose `refresh()` is single-flighted —
  concurrent 401s share one in-flight refresh call — so a burst of requests cannot trigger a refresh storm.
- **FR-011**: Every POST MUST carry an `Idempotency-Key` header (generated per request when the caller does
  not supply one); the unsafe-write methods (`createNode` / `createEdge` / `commitOp`) MUST accept an
  optional `{ idempotencyKey }` so a caller (notably the offline queue) can replay under a stable natural
  key (constitution VI).
- **FR-012**: The package MUST provide an `OfflineMutationQueue` that persists unsafe writes (`createNode`,
  `createEdge`, `commitOp`) to a `KeyValueStore` port and replays them on flush, with an in-memory store as
  the default.
- **FR-013**: `enqueue(key, spec)` MUST dedup on `key` — a duplicate enqueue of the same natural key is a
  no-op (returns `false`) — so the same logical mutation is never stored twice.
- **FR-014**: Each queued mutation MUST replay through the typed client carrying its natural `key` as the
  `Idempotency-Key`, so a replay after a dropped ack produces exactly ONE server effect (IDEMPOTENT-REPLAY).
- **FR-015**: On flush, each mutation MUST be classified by outcome — `ok` (applied → delete), `retry`
  (transient failure → retain) or `drop` (permanent failure → delete + report); transient codes
  (`NETWORK_ERROR`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `INTERNAL`, `CONFLICT`) retry and all other codes
  drop, so a poison mutation never wedges the queue.
- **FR-016**: `flush()` MUST be re-entrant-safe — a concurrent flush while one is in progress is a no-op —
  and MUST return a `FlushResult` of `{ sent, retained, dropped }`, where `dropped` is the list of
  permanently-rejected mutations so the caller can surface them without changing the exactly-once guarantee.
- **FR-017**: Pending mutations MUST replay in a stable order (oldest `createdAt` first, then by key) and
  dedup MUST survive an app restart (a fresh queue over the same store still rejects a duplicate key).
- **FR-018**: The `KeyValueStore` port MUST support `get` / `set` / `delete` / `keys(prefix)` so the queue
  can be backed by `localStorage` (web), `AsyncStorage` (RN), or the in-memory default (tests), and tested
  deterministically in the node env.
- **FR-019**: The `Idempotency-Key` generator MUST be injectable (defaulting to `crypto.randomUUID` with a
  robust fallback) so tests are deterministic and the client never reads a non-deterministic source it
  cannot control.
- **FR-020**: The package MUST ship a programmable fake transport plus envelope helpers (`ok` / `created` /
  `noContent` / `errEnvelope`) for unit and invariant tests, and MUST also be proven against a REAL
  `node:http` server over a socket (integration) — not only the fake.
- **FR-021**: The package MUST be framework-agnostic (no React/DOM dependency) and build standalone for web
  and React Native, with its wire types kept independent of the server packages.

### Key Entities *(include if feature involves data)*

- **HttpRequest / HttpResponse**: the transport boundary types — a request is `{ method, url, headers,
  body? }` (already-serialized JSON body); a response is `{ status, headers, body }` (parsed JSON or null).
- **AuthState**: the active principal as the client sees it — `{ accountId, workspaceId, role, token? }`.
  Display-only on the client; the server is the sole authority.
- **AuthProvider**: the port the client reads credentials from — `current()` returns the active
  `AuthState` or `null`, `refresh()` attempts to obtain fresh credentials and resolves `true` when usable.
- **ApiError**: the typed client error — `{ code: ApiErrorCode, message, status, details? }` with a derived
  `position` `{ line, column }` for parser errors. Every envelope error and transport failure becomes one.
- **ApiErrorCode**: the machine-readable error code set mirroring the server's `ErrorCode`
  (`VALIDATION_FAILED`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`,
  `QUOTA_EXCEEDED`, `PARSE_ERROR`, `INTERNAL`, `NETWORK_ERROR`, …).
- **QueuedMutation**: a persisted offline write — `{ key, spec, createdAt, attempts }`, where `spec` is one
  of `createNode` / `createEdge` / `commitOp`. The `key` is the natural id and doubles as the
  `Idempotency-Key`.
- **SendOutcome / FlushResult**: the per-mutation classification (`ok` / `retry` / `drop`) and the flush
  summary (`{ sent, retained, dropped }`).
- **KeyValueStore**: the durable-state port (`get` / `set` / `delete` / `keys(prefix)`) the queue persists
  to — `localStorage` (web), `AsyncStorage` (RN), or `MemoryKeyValueStore` (default/tests).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of successful client responses are returned as the unwrapped `.data`; a caller never
  receives a raw `{ data, meta }` envelope, and a 204/empty body yields `undefined` without throwing.
- **SC-002**: 100% of `{ error: { code } }` envelopes and transport failures are surfaced as a typed
  `ApiError` with a stable `code`/`status`; 0% reach the caller as a raw envelope or bare fetch rejection.
- **SC-003**: A single 401 results in exactly one refresh and exactly one retry; a persistent 401 results
  in exactly one refresh and exactly one retry and then a thrown error — 0 cases of more than one refresh
  per logical request and 0 infinite loops (proven by the REFRESH-ONCE invariant suite).
- **SC-004**: A queued write that commits server-side but loses its ack results in exactly ONE server
  effect after replay — 100% of dropped-ack replay cases produce one effect, 0% produce a duplicate
  (proven by the IDEMPOTENT-REPLAY invariant suite).
- **SC-005**: A duplicate enqueue of the same natural key is a no-op in 100% of cases (queue size
  unchanged), and dedup holds across a simulated restart over the same store.
- **SC-006**: A permanently-rejected (poison) mutation is dropped and reported, never retained — 0% of
  poison mutations remain in the queue after a flush.
- **SC-007**: The same client behaves identically over the fake transport and over a real `node:http`
  socket for URL building, header propagation, JSON parse, envelope unwrap, and error mapping (proven by
  the integration test).

## Assumptions

- The sync-server already exists and speaks the `{ data, meta }` / `{ error: { code, message, details } }`
  envelope over `/v1` REST + CRDT routes (epics 003/007/009 and later); this client targets that contract
  unchanged and adds no server route.
- Authentication uses the sync-server's dev-auth header stand-in (`x-account-id` / `x-workspace-id` /
  `x-role`, plus an optional `Authorization: Bearer` for future SSO/WebAuthn); real IdP-backed auth is
  deferred and will swap behind the same `AuthProvider` port without touching call sites.
- Workspace context is carried per request via the stamped headers; cache purging on workspace switch is
  the consuming app's responsibility (web/mobile epics) — this package provides the explicit per-request
  workspace, not a cache.
- The offline queue's natural `key` is a stable client-minted id (e.g. a client-minted node id) so it
  survives restarts and doubles as the `Idempotency-Key`; the server enforces exactly-once via that key.
- The `KeyValueStore` is provided by the consuming app (localStorage / AsyncStorage); this package ships
  only the in-memory default and the port.
- This package is pure framework-agnostic TypeScript (no React/DOM); component wiring, cache keying, and
  workspace-purge live in the web/mobile epics (023/024/029/030) that consume it.
- A live WebSocket presence/awareness channel is NOT part of this client; CRDT collaboration rides the
  REST op endpoints (load/commit/since) and the client never invents Yjs ops by hand.
- Safety invariants guarding this feature: **REFRESH-ONCE** — a 401 triggers exactly one refresh and one
  retry, never a storm or a loop (frontend Article 2); and **IDEMPOTENT-REPLAY** — a queued offline write
  replays to exactly one server effect, even after a dropped ack (frontend Article 4). Each is proven by a
  named invariant test (constitution Principles VI and IX).
