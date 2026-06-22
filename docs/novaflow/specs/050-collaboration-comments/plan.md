# Implementation Plan: Collaboration — Comments, @Mentions, Reactions, Followers

**Branch**: `050-collaboration-comments` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/050-collaboration-comments/spec.md`

## Summary

Make the NovaFlow graph conversational by expressing every collaborative primitive in the
existing node/edge model — no bespoke tables. A **comment** is a `Comment` node whose body rides
the existing `@novaflow/crdt` document plumbing, attached to its target by a `part_of` edge and to
its author by `created_by`. A **mention** is a `mentions` edge (already a system edge type) from a
Comment to a Person, reconciled on every body edit; "everything I'm mentioned in" is a reverse
traversal of those edges. A **reaction** is a `reacted_to` edge carrying an `emoji` property,
modeled as an add-wins observed-remove (OR-set) so concurrent offline add/remove converge. A
**follow** is a `subscribed_to` edge from a member to a node whose notifications cascade downward
along `part_of`.

Technical approach: register `Comment` as a system node type and `reacted_to` / `subscribed_to`
as system edge types in `@novaflow/graph-core`; add a thin `@novaflow/collaboration` domain package
holding the framework-agnostic logic (mention reconciliation, OR-set reaction folding, follower
cascade resolution, self-notification suppression) so web and mobile share it; mount new `/v1`
routes on the Fastify sync-server reusing the existing GraphService, CrdtService, PolicyService,
AuditService, and idempotency hook; add one SQL migration (`0004_collaboration`) that puts unique
partial indexes on the natural keys of `reacted_to` and `subscribed_to` edges plus a `mentions`
reverse-traversal index — the only schema change, and additive. Mention and follow activity emit
notification **events** to a durable outbox that the Epic 051 engine drains; this epic owns event
production and idempotent enqueue, not the transport.

## Technical Context

**Language/Version**: TypeScript 5.x, `strict` everywhere (Art. X). Node for the sync-server; ES
modules across the monorepo.

**Primary Dependencies**: pnpm workspaces + Turborepo; Fastify + `ws` (apps/sync-server); raw `pg`
+ the hand-written SQL migration runner (`packages/database`); Yjs behind `@novaflow/crdt` for
comment bodies; React 19 + Vite + TanStack Query + Zustand (apps/web); bare React Native
(apps/mobile). Reused domain packages: `graph-core` (nodes/edges, type registries, GraphService),
`permissions` (PolicyService / RBAC), `audit` (append-only AuditService), `notifications`
(`decide()` routing — Epic 051), `crdt` (CrdtService / op-log), `conflicts` (Conflict Cards),
`shared-kernel` (envelope, typed errors, clock), `api-client` (web/mobile transport + offline
queue), `view-blocks` (presentation-agnostic view models).

**Storage**: PostgreSQL via the existing `nodes`, `edges`, `crdt_ops`, `crdt_snapshots`,
`audit_log`, `idempotency_keys` tables. Comments are rows in `nodes` (`type = 'Comment'`); mentions
/ reactions / follows are rows in `edges` (`type` in `mentions` / `reacted_to` / `subscribed_to`),
with the reaction `emoji` stored in the existing `edges.properties` jsonb (no new column). One
additive migration adds unique partial indexes for natural keys and a `mentions` reverse index. A
new `notification_outbox` table (or the Epic-051-owned durable queue if already present) holds
enqueued events; this epic creates it only if 051 has not.

**Testing**: Vitest with the three project profiles — `unit` (pure logic: mention parsing/reconcile,
OR-set fold, cascade resolution, suppression), `integration` (route + Postgres round-trips, gated on
`TEST_DATABASE_URL`, skip cleanly when unset), and `invariants` (named safety properties:
cross-workspace isolation, authz-before-effect, exactly-once mention/notification, OR-set
convergence, append-only audit).

**Target Platform**: Linux/Node sync-server; modern-browser SPA (apps/web); iOS/Android via bare
React Native (apps/mobile) consuming the shared `api-client` + `collaboration` packages.

**Project Type**: Mobile + API web application within an existing Turborepo monorepo — server
(apps/sync-server) + web (apps/web) + mobile (apps/mobile) over shared domain/client packages.

**Performance Goals**: Mentions-inbox reverse traversal p95 < 300 ms on a workspace of 100k
comments (SC-003), backed by the `mentions` reverse (to_id) adjacency index. Follower-cascade
fan-out is bounded and runs off the request path (SC-004) so comment/reaction POSTs stay sub-200ms
p95 at the API boundary.

**Constraints**: No 500 on bad input — empty/oversized bodies and over-limit bursts return
machine-readable error codes / 429 (Art. IX, SC-009). Reaction add/follow are idempotent under
retry via natural-key unique indexes + the `Idempotency-Key` hook (Art. VI). All collaboration
artifacts carry `workspace_id` and are unreachable cross-workspace (Art. II). Authorization is
server-side against the resolved principal; client role headers are advisory only (Art. III).
Offline-capable: reaction/comment mutations key by a natural/idempotency id and replay to exactly
one effect via the existing `api-client` offline queue.

**Scale/Scope**: Four collaborative primitives, ~6–8 new `/v1` routes, one new shared domain
package, one additive migration, three new node/edge type registrations, web comment/reaction/follow
UI in apps/web (mobile parity deferred to the mobile build track but shared logic lands now). Target
workspace scale: 100k+ comments, high-fan-out epics with thousands of `part_of` descendants.

## Constitution Check

*GATE: must pass before Phase 0 research; re-checked after Phase 1 design.*

| # | Principle | Status | How this epic honors it |
|---|-----------|--------|--------------------------|
| I | Graph integrity & invariants | **PASS** | Comments/mentions/reactions/follows are pure nodes & edges — no duplication, no shadow tables. Threads resolve to a single non-Comment root via `part_of`; `part_of` containment stays acyclic (the cascade relies on it). Named invariant: a reply's thread always resolves to exactly one root target node. |
| II | Multi-tenancy isolation | **PASS** | Every Comment node and `mentions`/`reacted_to`/`subscribed_to` edge carries `workspace_id` (inherited from `nodes`/`edges`). Reverse traversals, comment lists, mentions inbox, and subscription lists filter by the principal's `workspaceId` (FR-024). Invariant: cross-workspace read/list/traverse of any collaboration artifact returns nothing. |
| III | Authorization — node/edge RBAC | **PASS** | Every action authorizes server-side against the resolved principal before any write: a member must be able to *read the target node* to comment/react/follow/mention into it (FR-025, SC-006). Comment edit/delete enforce author-or-admin ownership via the `created_by` edge (the spec's ownership signal, since `nodes` has no owner column today) through `PolicyService`. Client `x-role` stays advisory. Invariant: 0 unauthorized successes across the authz matrix. |
| IV | CRDT correctness | **PASS** | Comment bodies are Yjs docs over the existing `@novaflow/crdt` op endpoints (FR-001) — clients never hand-craft ops. Reactions are an add-wins observed-remove OR-set folded from `reacted_to` edge tombstones (FR-022), deterministic and order-independent. A comment `resolved` scalar uses the LWW register; an unresolvable scalar intent yields exactly one Conflict Card with an owner via `@novaflow/conflicts`. Invariant: concurrent offline add/remove of the same reaction converge byte-identically (SC-005). |
| V | Temporal & append-only | **PASS** | Comment delete is a tombstone (soft `deleted`), never a destructive overwrite; body history stays in append-only `crdt_ops`; every collaboration action writes one `audit_log` row via the trigger-protected `AuditService` (FR-005, FR-026, SC-008). Mention-suppression decisions are auditable (FR-010). Invariant: each action produces exactly one append-only audit entry; no history overwrite. |
| VI | Idempotency & exactly-once | **PASS** | `reacted_to` (reactor+emoji+target) and `subscribed_to` (follower+node) get unique partial indexes so retries collapse to one edge (FR-014, FR-020); the existing `Idempotency-Key` claim-first hook covers the POSTs. Each resolved mention produces exactly one notification event, deduped in the outbox under retry (FR-008, SC-002). Invariant: a retried follow/reaction/mention yields exactly one effect. |
| VII | Sandbox & egress safety | **PASS (N/A surface, honored)** | This epic runs no untrusted/third-party code, so it adds nothing to the in-process workflow sandbox. Mention parsing operates on plain collaborative text with a bounded body length; no code execution, no new egress. |
| VIII | Privacy & E2EE | **PASS** | Mention notifications are suppressed when the recipient cannot read the target node, so the engine never leaks node existence (FR-010, Art. II/III). Comments are part of the personal-data subgraph and erasure/pseudonymize coexists with append-only audit (tombstone + crypto-shred path, not history deletion). |
| IX | API & error discipline | **PASS** | All routes use the `{ data, meta }` envelope under `/v1`, machine-readable error codes, `Idempotency-Key` on unsafe writes, and precise validation errors — empty/oversized body → typed 4xx, over-limit burst → 429, never a 500 (FR-006, SC-009). Unresolved mentions are reported in response `meta`, not as an error (FR-012). |
| X | Clean / hexagonal architecture | **PASS** | Shared collaboration logic (mention reconcile, OR-set fold, cascade resolve, suppression) lives in a framework-agnostic `@novaflow/collaboration` package reused by web and mobile; the sync-server routes are a thin adapter over GraphService/CrdtService/PolicyService/AuditService ports; React/RN stays presentation-only. Cross-module use goes through the existing type registries and service ports, never a back-edge. Strict TS + boundary validation throughout. |

**Security / Operability requirements**: Collaborative write surfaces (comment create/edit,
reaction add, mention processing) are rate-limited per principal via a durable/shared counter
(FR-027, SC-009); the limiter port lands here and uses a Postgres-backed counter (swappable for
Redis later) so it is trusted beyond a single instance. The notification outbox is durable, not
in-memory. Structured request-id logging and a metrics counter for events-enqueued / suppressions
ride the existing sync-server observability surface.

**Result**: GATE PASS — no deviations requiring Complexity Tracking. The only schema change is an
additive migration (indexes + optional outbox table), consistent with the raw-SQL migration
constraint.

## Project Structure

### Documentation (this feature)

```text
specs/050-collaboration-comments/
├── plan.md              # This file (/speckit-plan output)
├── spec.md              # Feature specification (already written)
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output — Comment node + mentions/reacted_to/subscribed_to edges
├── quickstart.md        # Phase 1 output — comment→mention→follow→react walkthrough vs the API
├── contracts/           # Phase 1 output — /v1 route request/response contracts (OpenAPI-ish JSON)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/
├── collaboration/                         # NEW shared domain package (framework-agnostic, Art. X)
│   ├── package.json                       #   @novaflow/collaboration
│   ├── src/
│   │   ├── index.ts
│   │   ├── mentions.ts                    #   parse @refs, resolve→accountIds, reconcile add/remove edge sets
│   │   ├── mentions.unit.test.ts
│   │   ├── reactions.ts                   #   OR-set add-wins observed-remove fold; group-by-emoji aggregation
│   │   ├── reactions.unit.test.ts
│   │   ├── reactions.convergence.invariant.test.ts   #   SC-005 concurrent add/remove convergence
│   │   ├── followers.ts                   #   subscriber resolution + part_of cascade + self-suppression
│   │   ├── followers.unit.test.ts
│   │   ├── events.ts                      #   build mention/follow NotificationEvents (feeds Epic 051 decide())
│   │   └── events.unit.test.ts
│   └── tsconfig.json
├── graph-core/src/domain/
│   ├── edge-types.ts                      # EDIT: add 'reacted_to','subscribed_to' to SYSTEM_EDGE_TYPES
│   └── node-types.ts                      # EDIT: add def('Comment', { resolved? , body via CRDT docId })
├── database/src/
│   └── migrations.ts                      # EDIT: append { name:'0004_collaboration', sql: COLLABORATION }
│                                          #   unique partial idx on reacted_to (ws,from,to,emoji) live;
│                                          #   unique partial idx on subscribed_to (ws,from,to) live;
│                                          #   mentions reverse idx (ws,to_id) live; + notification_outbox*
└── notifications/src/
    └── outbox.ts                          # NEW* durable event outbox port + pg adapter (created here only
                                           #   if Epic 051 has not landed it; otherwise reused)

apps/sync-server/src/
├── routes.ts                              # EDIT: mount collaboration routes (or register a sub-plugin)
├── routes-collaboration.ts               # NEW: /v1 comment/mention/reaction/follow handlers (thin adapter)
├── routes-collaboration.integration.test.ts        # NEW: route + Postgres round-trips
├── collaboration-tenant-scope.invariant.test.ts    # NEW: Art. II cross-workspace isolation
├── collaboration-authz.invariant.test.ts           # NEW: Art. III authz-before-effect (SC-006)
├── collaboration-idempotency.invariant.test.ts      # NEW: Art. VI exactly-once mention/follow/reaction
└── rate-limit.ts                          # NEW: per-principal durable rate-limit port + pg counter (FR-027)

apps/web/src/
├── hooks/
│   ├── use-comments.ts                    # NEW: list/post/edit/delete comments via api-client + TanStack Query
│   ├── use-reactions.ts                   # NEW: add/remove + grouped aggregate (uses collaboration fold)
│   ├── use-followers.ts                   # NEW: follow/unfollow + subscriptions list
│   └── use-mentions-inbox.ts             # NEW: "everything I'm mentioned in" reverse-traversal query
├── components/
│   ├── comment-thread.tsx                 # NEW: threaded comments on the node inspector
│   ├── comment-thread.unit.test.tsx       # NEW
│   ├── reaction-bar.tsx                    # NEW: grouped emoji counts + react/unreact
│   ├── mention-input.tsx                   # NEW: @-autocomplete over workspace members
│   ├── mentions-inbox.tsx                  # NEW: inbox page/panel
│   └── node-inspector.tsx                 # EDIT: embed comment-thread + reaction-bar + follow toggle
└── lib/
    └── api-client.ts (via packages/api-client) # EDIT: add collaboration methods (see below)

packages/api-client/src/
├── client.ts                              # EDIT: comments/reactions/followers/mentions methods
├── types.ts                               # EDIT: Comment / Reaction / Subscription / MentionRef types
└── collaboration.unit.test.ts             # NEW: typed-error mapping + envelope unwrap for new endpoints

apps/mobile/                               # shared logic via @novaflow/collaboration + api-client;
                                           # RN screens land on the mobile build track (parity, not v1 gate)
```

`* notification_outbox` table and `notifications/src/outbox.ts` are created by this epic only if
Epic 051 has not already provided the durable queue; otherwise they are consumed, not authored
(see spec Assumptions on the 040 / 051 dependencies).

**Structure Decision**: Extend rather than fork. The sync-server gets one new route module
(`routes-collaboration.ts`) mounted from the existing `routes.ts`, reusing the already-constructed
GraphService / CrdtService / PolicyService / TemporalService and the `idempotency`/`context` hooks
— no new app. All reusable client + domain logic goes into the new framework-agnostic
`@novaflow/collaboration` package (mention reconcile, OR-set fold, cascade, event construction) so
web and mobile share one implementation (Art. X), with `graph-core` extended for the three type
registrations and `database` extended with one additive migration. Web UI is composed from new
hooks/components hung off the existing `node-inspector`. This keeps the change surface minimal,
honors hexagonal boundaries, and adds exactly one schema migration.

## Complexity Tracking

No constitutional deviations — Constitution Check is all PASS. This section is intentionally empty.
