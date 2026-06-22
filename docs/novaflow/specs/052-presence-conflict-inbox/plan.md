# Implementation Plan: Realtime-lite — Presence Heartbeat & Durable Conflict Inbox

**Branch**: `052-presence-conflict-inbox` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/052-presence-conflict-inbox/spec.md`

## Summary

Two independent value slices ship here, sharing only the workspace boundary so either can ship alone:

1. **Durable conflict inbox (P1)** — Today the only conflict store is the in-process
   `ConflictService` (`packages/conflicts/src/conflict-service.ts`, `Map`-backed), and the web
   `/conflicts` screen is an honest empty stub (`apps/web/src/components/conflict-card.tsx:69-75`)
   because no endpoint reads or resolves cards. The constitution names conflict inboxes as state that
   "must use a persistent / shared store before being trusted beyond a single instance," and
   Principle IV promises "exactly one Conflict Card with an owner and an audit entry" for unresolvable
   scalar intents. This epic introduces a **`ConflictStore` port** behind the existing `ConflictService`
   and a Postgres adapter (`PgConflictStore`) over a new `conflict_cards` table, then exposes
   `GET /v1/conflicts` (list, status-filtered, workspace-scoped) and `POST /v1/conflicts/:id/resolve`
   (idempotent, audited). The existing `ConflictCard`/`Candidate`/`Resolution` shapes
   (`packages/conflicts/src/conflict.ts`) and the resolve choices (`mine`/`theirs`/`merge`) are reused
   verbatim, so the merge engine and the already-built resolve UI need no shape change — the UI's local
   `ConflictCardData` type just gets fed real data through a new `@novaflow/api-client` method and a
   TanStack Query hook.

2. **Presence heartbeat (P2)** — Lightweight "who's viewing this node" awareness with no live `ws`
   server. Presence is modeled as an ephemeral **`viewing` edge** from a person node to the viewed node
   carrying a server-assigned `lastSeen` timestamp. The client posts a heartbeat (`POST
   /v1/nodes/:id/presence`) on an interval, queries current viewers (`GET /v1/nodes/:id/presence`), and
   sends an explicit leave (`DELETE /v1/nodes/:id/presence`). Because presence is ephemeral, expiry- and
   sweep-bounded, and must never enter dependency/impact/time-travel traversals, it is stored in a
   **dedicated `presence` table** (NOT the durable `edges` table) behind a `PresenceStore` port —
   keeping it out of every graph traversal by construction, with the `viewing` edge type registered for
   recognition only. A heartbeat is rejected unless the principal can read the target node, and is
   rate-limited per principal.

Both slices reuse the server-resolved principal (`requirePrincipal` → `policyPrincipal`), the
`{ data, meta }` envelope, the machine-readable error classes (`@novaflow/shared-kernel`), and the
existing `@novaflow/audit` ledger via the conflict service's `AuditPort`. No new ledger, no new
time-travel engine, and no websocket are introduced.

## Technical Context

**Language/Version**: TypeScript (strict everywhere; `noUncheckedIndexedAccess`-grade discipline).
Node.js runtime for the sync-server.

**Primary Dependencies**: Fastify + `ws` (sync-server, `apps/sync-server`); raw `pg` + hand-written SQL
migration runner (`packages/database`, inline `MIGRATIONS` in `migrations.ts`); React 19 + Vite +
TanStack Query + Zustand + `react-router-dom` (`apps/web`); bare React Native (`apps/mobile`). Domain
packages reused: `@novaflow/conflicts` (the `ConflictService` + `ConflictCard` shapes — extended with a
store port, not forked), `@novaflow/permissions` (RBAC `Action`/`MIN_ROLE`/`PolicyService`),
`@novaflow/graph-core` (node existence/read check, `EdgeTypeRegistry`/`SYSTEM_EDGE_TYPES`),
`@novaflow/audit` (the append-only ledger reached through `AuditPort`), `@novaflow/shared-kernel`
(`envelope`, error classes, `Clock`/`systemClock`, `uuidv7`), `@novaflow/api-client` (typed client +
auth refresh+retry). No new domain package is required; presence logic is small and lives in a new
`@novaflow/presence` package only if it must be shared with mobile (decided below: yes, framework-agnostic
expiry/selection logic lives in `@novaflow/presence` so web and mobile reuse it per Art. X).

**Storage**: PostgreSQL. Two new tables added via one migration (`0004_presence_conflict`):
- `conflict_cards` — durable: `id uuid PK`, `workspace_id uuid NOT NULL`, `node_id uuid NOT NULL`,
  `field text NOT NULL`, `candidates jsonb NOT NULL`, `owner text NOT NULL`, `status text NOT NULL`
  (`open`/`resolved`), `created timestamptz`, `resolution jsonb`. Partial unique index
  `conflict_cards_open_key ON (workspace_id, node_id, field) WHERE status = 'open'` enforces "at most one
  open card per node+field" (FR-006) at the DB level. Index `(workspace_id, status, created)` for the
  filtered list (FR-003). This table is **mutable** (resolve flips status) — it is NOT covered by the
  append-only trigger; the audit entry written on resolve is the append-only record.
- `presence` — ephemeral: `workspace_id uuid NOT NULL`, `node_id uuid NOT NULL`, `account_id uuid NOT
  NULL`, `last_seen timestamptz NOT NULL`, PK `(workspace_id, node_id, account_id)` so a repeated
  heartbeat is an UPSERT that refreshes in place (FR-015, never accumulates). Index `(node_id,
  last_seen)` for the viewer query + the expiry sweep. Distinct from `edges`/`nodes` so presence can
  never leak into a graph traversal (FR-012). Mutable/sweepable; not append-only.
Existing tables (`nodes`, `edges`, `audit_log`) are read/written only through their current repositories
and the audit port; no existing schema changes.

**Testing**: Vitest with the three configured projects — `unit`, `integration`, `invariants`. DB-backed
tests run against `TEST_DATABASE_URL` and skip cleanly when it is unset (constitution gate). Web
component tests run under the existing `apps/web` Vitest + Testing Library setup.

**Target Platform**: Linux/Node server (sync-server); modern browsers via Vite SPA (`apps/web`); bare
React Native (`apps/mobile`) consumes the same `@novaflow/api-client` + `@novaflow/presence` for
cross-platform presence and conflict surfaces.

**Project Type**: Web application + shared domain packages in a pnpm/Turborepo monorepo (backend
sync-server, web SPA, RN mobile, plus framework-agnostic TS packages).

**Performance Goals**: `GET /v1/conflicts` serves a workspace's open cards on the
`(workspace_id, status, created)` index in < 100 ms p95 without scanning other workspaces' rows.
`GET /v1/nodes/:id/presence` returns current viewers (a single indexed read with a server-clock expiry
predicate) in < 50 ms p95, suitable for ~3-5s client polling. Heartbeat UPSERT is one indexed write.
The expiry sweep is a periodic bounded `DELETE` (interval ~expiry-window), keeping the `presence` table
size ∝ active viewers (FR-019/SC-007).

**Constraints**: Cross-workspace isolation is absolute (Art. II): every conflict and presence query
filters by `workspace_id` from the server-resolved principal, never a client value. No 500 on bad,
forbidden, or cross-workspace input — heartbeat-to-unreadable-node, resolve-of-other-workspace-card,
bad filters, and unknown card ids return machine-readable error codes (Art. IX). Expiry is judged
against the **server clock** (`systemClock`), never a client-supplied `lastSeen`, so a skewed client
cannot keep itself artificially present or vanish. Resolve is idempotent: re-resolving a resolved card
returns the existing resolution and writes zero additional audit entries (FR-005). Heartbeats are
rate-limited per principal (FR-020). UI never blank-screens — list/resolve/presence errors render a
banner/boundary.

**Scale/Scope**: Per-workspace open-conflict counts are small (tens–hundreds); presence is bounded by
concurrent viewers per node (typically single digits). Scope: 1 DB migration (2 tables), the
`ConflictStore`/`PresenceStore` ports + Postgres adapters, 5 new endpoints
(`GET /v1/conflicts`, `POST /v1/conflicts/:id/resolve`, `POST`/`GET`/`DELETE /v1/nodes/:id/presence`),
2 new permission Actions, one new `@novaflow/presence` package, `@novaflow/api-client` + web hook/UI
wiring (turning the stub inbox real + a presence avatars component), and the test matrix below.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| I | Graph integrity & invariants | **PASS** | Named invariants: (a) *"the `viewing` presence edge never appears in impact/dependency/time-travel traversals"* (`presence-not-in-graph.invariant.test.ts`) — guaranteed by construction because presence lives in a dedicated `presence` table, not `edges`; (b) *"at most one open conflict card per (workspace, node, field), enforced even under concurrent detect"* (`conflict-dedup.invariant.test.ts`, backed by the partial unique index). Presence adds no cycle-able dependency edge. |
| II | Multi-tenancy — workspace isolation | **PASS** | `conflict_cards.workspace_id` and `presence.workspace_id` are filtered on every read, list, query, resolve, heartbeat, and sweep using the principal's `workspaceId`, never a client header/body. Invariant test asserts workspace B's cards/presence are never listable, readable, or resolvable from A (SC-005). Web purges conflict/presence query cache on workspace switch (mirrors existing `use-nodes`/`WorkspaceSwitcher` behavior). |
| III | Authorization — node/edge RBAC | **PASS** | New Actions `conflict:read`/`conflict:resolve` added to `MIN_ROLE` (member+). Presence reuses `node:read` (a heartbeat may only target a node the principal can read — FR-017/FR-006-presence). Endpoints call `policy.assertCan(policyPrincipal(p), ...)` and verify card/node ownership of the workspace; cross-workspace or under-roled requests → `ForbiddenError`/`NotFoundError` (machine-readable), never 500. The resolver and viewer identity recorded are the **server-resolved** principal, never client-supplied. Server stays sole authority via `requirePrincipal`/`policyPrincipal`. |
| IV | CRDT correctness | **PASS** (core to P1) | This epic makes the constitutional guarantee real: an unresolvable scalar intent surfaced by the merge engine now produces **exactly one durable** Conflict Card with an owner and (on resolve) an audit entry, surviving restart. `ConflictService.detect/resolve` logic and the LWW `resolveScalar` path are reused unchanged; only the backing store moves from `Map` to the `ConflictStore` port (FR-001/FR-007). Resolve choices stay `mine`/`theirs`/`merge`; a `merge` value outside the candidate set is recorded verbatim and audited (edge case). Clients never invent ops. |
| V | Temporal & append-only | **PASS** | The single `conflict.resolved` append goes through the existing `AuditPort` → `@novaflow/audit` ledger over the append-only `audit_log` (trigger-protected); re-resolve writes zero additional entries (FR-005/SC-004). The mutable `conflict_cards` and `presence` tables are deliberately NOT append-only (status flips, heartbeat upserts, sweep deletes) — they hold live operational state, while history/accountability lives in the append-only `audit_log`. Presence is explicitly excluded from time-travel surfaces (Invariant I.a). |
| VI | Idempotency & exactly-once | **PASS** | Resolve is idempotent at the domain level: the resolved-card guard returns the existing resolution and emits no second audit entry on retry; two near-simultaneous resolves are serialized so exactly one wins and audits once (a row-level conditional `UPDATE ... WHERE status='open'` makes the winner deterministic — FR-005, edge case "two near-simultaneous resolves"). Heartbeat is naturally idempotent via the PK UPSERT (one row per member+node, FR-015). `POST /v1/conflicts/:id/resolve` accepts the standard `Idempotency-Key` middleware already mounted in `app.ts` for defense in depth. |
| VII | Sandbox & egress safety | **PASS (not touched)** | No untrusted/third-party code path, no new network egress, no new event-loop-blocking work is introduced — all conflict/presence code is first-party and I/O-bound (indexed Postgres reads/writes + a periodic bounded sweep). The workflow sandbox is unaffected. |
| VIII | Privacy & E2EE | **PASS** | Presence exposes only identity + last-seen of co-viewers within the same workspace, gated by node-read permission, so it can never reveal a node a person cannot see (FR-017). Presence is ephemeral and is never part of the personal-data subgraph history (it expires/sweeps). Conflict candidates store the already-recorded competing scalar values + authorship that the merge engine produced; no new personal data class is introduced. No E2EE feature is enabled/disabled here. |
| IX | API & error discipline | **PASS** | All five endpoints return the `{ data, meta }` envelope under `/v1`. Bad status filter, unknown/cross-workspace card id, heartbeat to a missing/unreadable node, and already-resolved resolve all return precise machine-readable codes — never a 500 (SC-009). Web surfaces unwrap `.data`, map `{ error: { code } }` to typed errors via `@novaflow/api-client`, render `ErrorBanner`/`ErrorBoundary` (reusing `status.tsx`/existing boundary), never blank-screen; 401 triggers exactly one refresh+retry via the existing auth path. |
| X | Clean / hexagonal architecture | **PASS** | The durable backing is reached through a **`ConflictStore` port** (and a `PresenceStore` port); `ConflictService` depends on the interface, not on `pg`, so the domain package keeps no infra back-edge. Postgres adapters (`PgConflictStore`, `PgPresenceStore`) live in infrastructure. Framework-agnostic presence selection/expiry logic lives in `@novaflow/presence`, reused by web + mobile; React/RN components stay thin presentation. Strict TS + boundary validation (Fastify JSON-schema on bodies/params) on every new route. |

**Result**: All ten principles PASS. No deviation requires justification — the work fits the existing
port/adapter, envelope, audit, and migration patterns; the partial unique index and the conditional
`UPDATE` are standard SQL within those patterns, not architectural deviations. **Complexity Tracking is
intentionally empty.**

## Project Structure

### Documentation (this feature)

```text
specs/052-presence-conflict-inbox/
├── plan.md              # This file (/speckit-plan output)
├── spec.md              # Feature spec (already written)
├── research.md          # Phase 0: presence store-vs-edges decision, expiry/sweep strategy, idempotent-resolve race
├── data-model.md        # Phase 1: conflict_cards + presence tables, ConflictCard/Candidate/Resolution, ViewingPresence
├── quickstart.md        # Phase 1: force a conflict → restart → GET/resolve; two-client heartbeat → expiry
├── contracts/           # Phase 1: openapi for /v1/conflicts(:id/resolve) + /v1/nodes/:id/presence (POST/GET/DELETE)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/sync-server/src/
├── conflict-routes.ts                       # NEW: GET /v1/conflicts (status filter, ws-scoped), POST /v1/conflicts/:id/resolve (idempotent, audited)
├── presence-routes.ts                       # NEW: POST/GET/DELETE /v1/nodes/:id/presence (heartbeat / viewers / leave); node-read gate; rate-limit
├── presence-rate-limit.ts                   # NEW: per-principal heartbeat limiter (in-process token bucket; pluggable store per Art. constraint)
├── routes.ts                                # EXTEND: register conflict + presence routes; construct stores/services
├── app.ts                                   # EXTEND: build PgConflictStore/PgPresenceStore + start the presence sweep timer
├── conflict-routes.integration.test.ts      # NEW: list/filter, resolve, restart-durability, dedup, cross-ws isolation, authz code (no 500)
├── presence-routes.integration.test.ts      # NEW: heartbeat/query/leave, expiry by server clock, refresh-in-place, unreadable-node reject, isolation
├── presence.invariant.test.ts               # NEW: presence never appears in impact/dependency/time-travel; expired not returned; bounded store
└── conflict-resolve.invariant.test.ts       # NEW: exactly one audit entry per resolve; idempotent re-resolve; one winner under concurrent resolve

packages/conflicts/src/
├── conflict-store.ts                        # NEW: ConflictStore port (upsertOpen, listByWorkspace(status), getInWorkspace, resolveIfOpen)
├── conflict-service.ts                      # EXTEND: take a ConflictStore (default = in-memory adapter) instead of the bare Maps; logic unchanged
├── in-memory-conflict-store.ts              # NEW: Map-backed adapter (preserves current behavior for unit tests / default)
├── conflict-store.unit.test.ts             # NEW: dedup-open, status filter, resolve-if-open semantics against the in-memory adapter
├── conflict-cards.invariant.test.ts         # EXTEND: dedup + exactly-one-audit asserted via the port, not the Map internals
└── index.ts                                 # EXTEND: export ConflictStore, InMemoryConflictStore

packages/conflicts-pg/                        # NEW PACKAGE @novaflow/conflicts-pg (infra adapter; keeps pg out of the browser-safe @novaflow/conflicts)
├── src/
│   ├── pg-conflict-store.ts                 # PgConflictStore implements ConflictStore over conflict_cards (partial-unique upsert, conditional resolve)
│   ├── pg-conflict-store.integration.test.ts# durable across reconnect, dedup index, conditional resolve race, ws scope
│   └── index.ts
├── package.json
├── tsconfig.json
└── tsup.config.ts

packages/presence/                            # NEW PACKAGE @novaflow/presence (framework-agnostic; PresenceStore port + selection/expiry logic)
├── src/
│   ├── presence.ts                          # ViewingPresence type, isExpired(lastSeen, now, windowMs), selectActive() pure helpers
│   ├── presence-store.ts                    # PresenceStore port (heartbeat/upsert, listActive(nodeId, now), leave, sweep(now))
│   ├── pg-presence-store.ts                 # PgPresenceStore implements PresenceStore over the presence table (UPSERT, expiry predicate, sweep DELETE)
│   ├── presence.unit.test.ts               # isExpired/selectActive boundaries (server-clock only)
│   ├── pg-presence-store.integration.test.ts# refresh-in-place (one row), expiry, leave, sweep bounds, ws scope
│   └── index.ts
├── package.json
├── tsconfig.json
└── tsup.config.ts

packages/database/src/
└── migrations.ts                            # EXTEND: add 0004_presence_conflict (conflict_cards + presence tables, indexes, partial-unique)

packages/graph-core/src/domain/
└── edge-types.ts                            # EXTEND: register 'viewing' as a recognized (non-dependency, non-system-durable) edge type

packages/permissions/src/
├── roles.ts                                 # EXTEND: add 'conflict:read' + 'conflict:resolve' Actions to Action + MIN_ROLE (member)
└── roles.unit.test.ts                       # EXTEND: conflict actions gating (guest denied, member allowed)

packages/api-client/src/
├── client.ts                                # EXTEND: listConflicts(status), resolveConflict(id, choice, value), heartbeat/getPresence/leavePresence(nodeId)
├── types.ts                                 # EXTEND: ConflictCard/Resolution DTOs, PresenceViewer, ResolveChoice
└── client.unit.test.ts                      # EXTEND: typed unwrap + error mapping for the new methods

apps/web/src/
├── components/
│   ├── conflict-card.tsx                    # EXTEND: replace the stub ConflictInbox with a live, data-fed inbox; ConflictCard stays as-is
│   ├── conflict-card.unit.test.tsx          # EXTEND/NEW: inbox renders real cards, resolve calls endpoint, error banner not blank
│   ├── presence-bar.tsx                     # NEW: avatar/name strip of current viewers for the open node
│   └── presence-bar.unit.test.tsx           # NEW: lists viewers, drops expired on refetch, empty state
└── hooks/
    ├── use-conflicts.ts                     # NEW: TanStack Query hooks (list open cards, resolve mutation w/ cache invalidate)
    └── use-presence.ts                      # NEW: heartbeat-on-interval + poll viewers + leave-on-unmount hook

apps/mobile/                                  # (downstream) consumes @novaflow/api-client + @novaflow/presence for the same surfaces
```

**Structure Decision**: Web-application + shared-packages monorepo layout (the project's established
shape). Conflict durability is delivered by extending the existing `@novaflow/conflicts` package with a
`ConflictStore` **port** (keeping the package browser-safe — the web bundle must not pull `pg`, per the
note already in `conflict-card.tsx`) and putting the Postgres adapter in a separate
`@novaflow/conflicts-pg` infra package. Presence gets its own framework-agnostic `@novaflow/presence`
package (port + pure expiry/selection logic + its pg adapter) so web and mobile reuse the awareness
logic (Art. X). The server wiring extends `apps/sync-server/src` with focused `conflict-routes.ts` /
`presence-routes.ts` modules rather than bloating `routes.ts`, and `app.ts` constructs the pg stores and
starts the bounded presence sweep timer. One additive migration (`0004_presence_conflict`) creates both
tables; no existing schema is altered.

## Complexity Tracking

> No constitutional deviations. The work fits the project's existing port/adapter, `{ data, meta }`
> envelope, append-only-audit, and inline-SQL-migration patterns. This section is intentionally empty.
