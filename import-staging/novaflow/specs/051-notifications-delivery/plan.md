# Implementation Plan: Notifications — Delivery, Inbox & Routing

**Branch**: `051-notifications-delivery` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/051-notifications-delivery/spec.md`

## Summary

NovaFlow already owns a complete, deterministic routing *brain* — `decide()` in
`packages/notifications/src/rules.ts` (`deliver | batch | defer`, quiet-hours, urgent-bypass, digest,
and a "why fired" `reasons[]` trace) — that has **zero callers**, no persistence, no HTTP surface, no
inbox, and only a bare `Channel` type literal. This epic turns that brain into a working nervous system
end-to-end.

Technical approach: keep `decide()` as the single, untouched source of routing truth and build five
collaborating layers around it inside the existing hexagonal boundaries.
1. **Producer (domain, in `packages/notifications`)** — a pure function that turns a graph-activity event
   (mention / assignment / follower change, sourced from epic 050) into per-recipient notification events,
   excludes the actor, and keys each by a natural event id for idempotency.
2. **Channel-port + transport registry (domain port + adapters)** — `in_app` and `email` transports
   behind a `ChannelTransport` port; `push` is registered as a known-but-unsupported channel that records
   "queued/unsupported" without erroring.
3. **Durable persistence (`packages/database` migration + repository in sync-server)** — Notification as a
   graph **node** (`type: 'notification'`), `subscribed_to` and `notified_about` as **edges**, plus a
   `notification_preferences` table and a `notification_deliveries` table for bounded-retry / exactly-once
   delivery state, reusing the existing `idempotency_keys` table for the producer's natural key.
4. **Delivery worker (sync-server background poller)** — polls the durable store for due notifications
   (`deliver` now, or `defer`/`batch` whose `scheduledFor` has arrived), dispatches via the registry,
   combines a user's `batch` items into a single digest, retries with a bounded budget, and marks `failed`
   on exhaustion (signal never silently lost).
5. **Inbox API + web UI** — `/v1/notifications*` routes (list / unread-count / mark-read / mark-all-read /
   preferences GET-PATCH / subscribe / unsubscribe) under the `{ data, meta }` envelope, plus a shared
   `api-client` slice and a React 19 inbox + preferences screen.

The server is the sole authority: a member may read/mutate only notifications addressed to themselves,
authorization resolves from the request principal (never a client-supplied recipient id), and every row
carries `workspace_id`.

## Technical Context

**Language/Version**: TypeScript (strict everywhere), Node.js (Fastify sync-server), React 19 (web),
bare React Native (mobile shells).

**Primary Dependencies**: Fastify + `ws` (apps/sync-server); raw `pg` + the hand-written SQL migration
runner (`@novaflow/database`); existing domain packages reused as-is — `@novaflow/notifications`
(`decide()`), `@novaflow/graph-core` (nodes/edges + `SYSTEM_EDGE_TYPES`/`SYSTEM_NODE_TYPES` registries),
`@novaflow/permissions` (`PolicyService`, `canReadNode`), `@novaflow/shared-kernel` (`envelope`,
typed errors, `systemClock`), `@novaflow/api-client` (transport + TanStack-Query-ready logic),
`@novaflow/view-blocks` (shared presentation logic). React 19 + Vite + TanStack Query + Zustand (web).

**Storage**: PostgreSQL via raw `pg`. New schema added through `MIGRATIONS` in
`packages/database/src/migrations.ts` (next migration `0004_notifications`). Notification = graph **node**
(`nodes`, `type='notification'`); follows/links = **edges** (`subscribed_to`, `notified_about`); two new
relational tables (`notification_preferences`, `notification_deliveries`); producer idempotency reuses the
existing `idempotency_keys` table. Append-only triggers on `crdt_ops`/`audit_log` are untouched.

**Testing**: Vitest with the project's three projects — `unit` (`*.unit.test.ts`), `integration`
(`*.integration.test.ts`, DB-backed; skip cleanly when `TEST_DATABASE_URL` is unset), and `invariants`
(`*.invariant.test.ts`). The two named safety invariants (INV-051-A no-leak/self-notify, INV-051-B
exactly-once) ship as invariant tests with real paths.

**Target Platform**: Linux/Node server (sync-server); modern browser SPA (web); iOS/Android via bare RN
(shared logic only in scope).

**Project Type**: Web service + web/mobile clients in a pnpm + Turborepo monorepo (shared-core / thin-shell).

**Performance Goals**: Deliver-now notifications visible in the inbox within 5s of the triggering action
(SC-002); delivery-worker poll interval ≤ 5s. Producer fan-out handles ≥100 distinct recipients per event
with one notification each, no drops/dupes (SC-005). Inbox list is paginated, newest-first, server-side.

**Constraints**: All routing math is UTC (inherited from `decide()`); `decide()` is reused, never
re-implemented or mutated (FR-007). Bounded retry budget for transports; exactly-once per notification per
channel. No 500 on bad input — precise machine-readable validation errors. The delivery worker is an
in-process interval poller over the durable store (a dedicated `ws` real-time push path stays deferred,
consistent with the repo's deferred `ws` server). Email sits behind a port; tests use a capturing fake,
no live SMTP.

**Scale/Scope**: One new durable subsystem (~3 new domain modules in `packages/notifications`, 1 DB
migration, ~7 `/v1` routes, 1 background worker, 1 web inbox + preferences surface, 1 shared api-client
slice). Survives restart with zero loss of pending/deferred/batched notifications; a second instance
reading the same store sees identical state (SC-008).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Verdict | How this epic satisfies it |
|---|-----------|---------|----------------------------|
| I | Graph integrity & invariants | **PASS** | Notifications are graph **nodes** (`type='notification'`), follows are `subscribed_to` edges, subjects link via `notified_about` edges — no bespoke duplication of the graph model. `notification` joins `SYSTEM_NODE_TYPES`; `subscribed_to` + `notified_about` join `SYSTEM_EDGE_TYPES`. The two named invariants below are the trust spine. |
| II | Multi-tenancy — workspace isolation | **PASS** | Every notification node, `notification_preferences` row, `notification_deliveries` row, and every edge carries `workspace_id`; all reads/writes/deliveries filter on the principal's `workspaceId`. INV-051-A asserts a notification carries the recipient's own `workspace_id` and W2 data is never reachable from W1 (US1 scenario 5). |
| III | Authorization — node/edge RBAC | **PASS** | The producer creates a notification only if the recipient `canReadNode` the source node at production time (FR-003) — a notification never surfaces a node the recipient cannot see. Routes resolve the recipient from `requirePrincipal` only; a member may read/mutate only their own notifications and may follow only nodes they can read (FR-023, FR-028, US5 scenario 5). Client role/claims drive UI affordances only. |
| V | Temporal & append-only | **PASS (with note)** | `crdt_ops`/`audit_log` append-only triggers are untouched. Notification *status* (`pending→sent/read→failed`) and `notification_deliveries` are **mutable operational state**, deliberately stored outside the append-only ledger; meaningful activity (delivery, read) is reconcilable with the audit log, never by rewriting history (FR-030). No new append-only trigger is needed for operational counters. |
| VI | Idempotency & exactly-once | **PASS** | Producer is keyed by a natural event id (actor+subject+kind+source-change) via the existing `idempotency_keys` table → exactly one notification per recipient on retry (FR-004, INV-051-B). `subscribed_to` is set-like with a unique natural key (follower+node) → idempotent follow (FR-013/US5-4). Delivery carries a per-notification-per-channel key in `notification_deliveries` → no duplicate send on retry; digest combines a user's batch items into one delivery (FR-017). |
| VII | Sandbox & egress safety | **N/A** | This epic runs no untrusted/third-party code. The email adapter performs outbound egress, but it is first-party, behind a port, deny-by-default in tests (capturing fake), and not the workflow sandbox; no new event-loop-sharing untrusted execution is introduced. |
| IX | API & error discipline | **PASS** | All `/v1/notifications*` routes use the `{ data, meta }` envelope and machine-readable error codes; invalid preferences (e.g. `startHour:25`) are rejected with a precise validation error and no partial write — never a 500 (FR-022, US4-3). Clients unwrap `.data` and map `{ error: { code } }` to typed errors; the web inbox renders a banner/boundary on error rather than blank-screening (FR-026). |
| X | Clean / hexagonal architecture | **PASS** | The producer, `decide()` routing, and the `ChannelTransport` port live in framework-agnostic `packages/notifications` with no infra dependency. New transports are added through the registry (a port), never a back-edge into the producer or routing (FR-016). Inbox/badge logic lives in `@novaflow/api-client` reused by web and mobile; React/RN components are thin presentation (FR-024/FR-025). Strict TS + Zod/JSON-schema boundary validation. |

**Security & Operability (constitution §Security):** Durable state is durable — the notification queue
moves from the engine's *non-existent* in-memory notion to PostgreSQL (preferences, deliveries,
notification nodes), satisfying the "notification queues must use a persistent/shared store" requirement.
Principal resolution stays behind `resolvePrincipal`/`requirePrincipal` (the single swap point), so real
auth (epic 041) replaces it without touching routes. Observability is delivered: structured logs with
request/correlation ids and produced/delivered/failed counters (FR-029).

No constitution violation requires a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/051-notifications-delivery/
├── plan.md              # This file
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output (/speckit-plan)
├── quickstart.md        # Phase 1 output (/speckit-plan)
├── contracts/           # Phase 1 output — /v1/notifications* OpenAPI-ish JSON-schema
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/notifications/src/                 # EXTEND the dead-but-tested routing package
├── rules.ts                                # REUSE unchanged — decide(), quiet-hours, digest, trace
├── producer.ts                             # NEW — graph activity → per-recipient NotificationEvent[]
│                                           #   (actor-exclusion, candidate resolution, natural event key)
├── producer.unit.test.ts                   # NEW — self-notify exclusion, dedup key, recipient set
├── channel.ts                              # NEW — ChannelTransport port + TransportRegistry
│                                           #   (in_app | email | push; push = unsupported/queued)
├── channel.unit.test.ts                    # NEW — registry dispatch + push-no-error
├── digest.ts                               # NEW — combine a user's batch items into one digest payload
├── digest.unit.test.ts                     # NEW — single-digest, no-empty-digest
├── notifications.invariant.test.ts         # EXTEND/REUSE — engine determinism invariant
├── exactly-once.invariant.test.ts          # NEW — INV-051-B (producer dedup + delivery dedup)
└── index.ts                                # EXTEND exports (producer, channel, digest)

packages/database/src/
├── migrations.ts                           # EXTEND — add 0004_notifications:
│                                           #   notification_preferences, notification_deliveries tables;
│                                           #   indexes for due-notification polling (status, scheduled_for)
└── schema.integration.test.ts             # EXTEND — assert new tables/indexes exist

packages/graph-core/src/domain/edge-types.ts # EXTEND SYSTEM_EDGE_TYPES += subscribed_to, notified_about
packages/graph-core/src/domain/node-types.ts  # EXTEND SYSTEM_NODE_TYPES += notification (path per registry)

apps/sync-server/src/
├── notifications/
│   ├── repository.ts                       # NEW — PgNotificationRepository (nodes+edges+prefs+deliveries),
│   │                                       #   all workspace-scoped; due-notification query
│   ├── service.ts                          # NEW — orchestrates producer → decide() → persist; read/mark APIs
│   ├── worker.ts                           # NEW — interval poller: dispatch due, digest, bounded retry, failed
│   ├── email-transport.ts                  # NEW — EmailTransport adapter behind ChannelTransport port
│   ├── email-transport.fake.ts             # NEW — capturing fake adapter for tests (no live SMTP)
│   └── in-app-transport.ts                 # NEW — InAppTransport (marks notification node visible/sent)
├── routes.ts                               # EXTEND — register /v1/notifications* (see contracts)
├── notifications-routes.integration.test.ts# NEW — list/unread/mark/prefs/subscribe envelope + authz + tenancy
├── notifications.invariant.test.ts         # NEW — INV-051-A no-leak/self-notify at the route boundary
├── guards.ts                               # REUSE requirePrincipal / policyPrincipal
├── context.ts                              # REUSE Principal (single auth swap point)
└── idempotency.ts                          # REUSE for the producer's natural event key

apps/web/src/
├── components/
│   ├── inbox-view.tsx                      # NEW — list (actor, summary, time, why-fired, source link),
│   │                                       #   per-item mark-read, mark-all-read, unread badge
│   ├── inbox-view.unit.test.tsx            # NEW
│   ├── notification-preferences.tsx        # NEW — quiet hours / digest / urgent-bypass / per-category channels
│   └── notification-preferences.unit.test.tsx # NEW
├── hooks/
│   └── use-notifications.ts                # NEW — TanStack Query hooks over api-client (list/count/mutations)
└── components/app-shell.tsx               # EXTEND — mount inbox entry point + unread badge

packages/api-client/src/
├── notifications.ts                        # NEW — framework-agnostic inbox/prefs/subscribe calls (web+mobile)
├── notifications.unit.test.ts              # NEW
└── index.ts                                # EXTEND exports
```

**Structure Decision**: Web-service + clients monorepo layout. Routing logic is **extended in place** in
the already-tested `packages/notifications` (producer, channel port, digest) so the proven `decide()`
stays the single source of truth; **durable schema is added** as migration `0004_notifications` in
`packages/database` (relational tables) plus graph nodes/edges via the existing repositories; the
**HTTP surface, repository, service, worker, and transports are new modules under
`apps/sync-server/src/notifications/`** wired into the existing `routes.ts`; **client logic is new in the
shared `@novaflow/api-client`** and consumed by a thin React inbox in `apps/web`, leaving the same logic
reusable by `apps/mobile`. Existing `graph-core`, `permissions`, `shared-kernel`, `api-client`,
`context.ts`, `guards.ts`, and `idempotency.ts` are reused, not forked.

## Complexity Tracking

> No constitution deviation requires justification. The single notable architectural choice —
> notification *status* and `notification_deliveries` are mutable operational tables rather than
> append-only ledger rows — is intentional and within Principle V (operational state is reconcilable with,
> not stored in, the append-only audit), so it is recorded as a PASS note above rather than a violation.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| (none) | — | — |
