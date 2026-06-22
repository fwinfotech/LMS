# NovaFlow Constitution

NovaFlow is open-core, real-time, **graph-native** task & project management: every entity — task, doc,
goal, person, dependency — is a node in one connected graph, related by edges. These principles are
non-negotiable and every feature inherits them. They are derived from `NovaFlow-PRD.md` v2.0 and the
build constitution in `docs/novaflow-roadmap.md`.

## Core Principles

### I. Graph integrity & invariants (NON-NEGOTIABLE)

Nodes and edges are the only model. A node lives in many contexts via edges, never by duplication.
Aggregates protect their own rules; cycles in dependency edges are detected, not stored. Every feature
proves at least one safety property with a named invariant test (the trust spine). New behavior that
touches the graph MUST state which invariant guards it.

### II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)

Every row carries `workspace_id`. Workspace context is explicit in the application layer, never inferred.
Data from workspace A is never reachable from workspace B — across read, query, update, delete, traverse,
impact, link, and share. The client mirrors this: switching workspace purges cached data.

### III. Authorization — node/edge RBAC (NON-NEGOTIABLE)

No protected action without a role. Resource-ownership checks apply; a lower role cannot perform a
higher-privileged action; a shared view cannot leak nodes the sharer cannot see. The server is the sole
authority — client-side role/claims drive UI affordances only. Per-node ownership (`created_by`) MUST be
enforced where a feature relies on it, not merely modeled.

### IV. CRDT correctness

Collaborative content rides Yjs ops behind the `@novaflow/crdt` adapter; scalars use an LWW register
(Lamport ts, server-seq tiebreak); sets use an add-wins observed-remove set. Merges are deterministic and
order-independent. Unresolvable scalar intents produce exactly one Conflict Card with an owner and an
audit entry. Clients never invent ops by hand; collaborative edits stay binary over the op endpoints.

### V. Temporal & append-only (NON-NEGOTIABLE)

`crdt_ops` and `audit_log` are append-only — database triggers block UPDATE/DELETE. History is the
source of truth for time-travel. Restores are new ops, never destructive overwrites. Erasure coexists
with the append-only audit via crypto-shred / pseudonymize, never by deleting history.

### VI. Idempotency & exactly-once

Unsafe writes (link/enroll-style edges, connector sync, webhooks, payments) carry a natural key with a
unique constraint and an `Idempotency-Key`; a retried write produces exactly one effect. Offline client
mutations key by a natural/idempotency id and replay to exactly one server effect, surviving reconnect.

### VII. Sandbox & egress safety

Workflow / connector / third-party code runs under hard quotas (CPU, wall-clock, memory, external calls).
Network egress is deny-by-default behind an admin allow-list. Runaways are killed and quarantined. Code
that can run untrusted or third-party logic MUST NOT share the API process's event loop where a
synchronous runaway could starve it — isolate before exposing.

### VIII. Privacy & E2EE

E2EE projects disable server features per the §6.4 feature matrix, and the UI states the tradeoff at
enable time. Personal data is a bounded subgraph: subject-access export and erasure operate over that
subgraph and are reconcilable with the append-only audit.

### IX. API & error discipline

Machine-readable error codes, a `{ data, meta }` envelope, `/v1` versioning, `Idempotency-Key` on unsafe
writes, and precise parser errors (line/col) — never a 500 for bad input. Clients unwrap `.data` and map
`{ error: { code } }` to typed errors; a 401 triggers exactly one refresh+retry, never a loop. The UI
never blank-screens on an error: it renders a banner or boundary.

### X. Clean / hexagonal architecture

Domain has no infrastructure dependency. Cross-module extension goes through ports / registries, never a
back-edge. Logic lives in framework-agnostic packages (`api-client`, `view-blocks`, domain packages)
reused by web and mobile; React/RN components are thin presentation. Strict TypeScript, boundary
validation (Zod / JSON-schema), tested and gated.

## Stack & Architecture Constraints

- **Locked stack**: TypeScript strict everywhere · pnpm workspaces + Turborepo · Fastify + `ws`
  sync-server (Node) · PostgreSQL (raw `nodes`/`edges`/`crdt_ops`/`crdt_snapshots` + jsonb/bytea,
  adjacency + GIN + partial indexes, append-only triggers) · Yjs behind `@novaflow/crdt` · React 19 +
  Vite + TanStack Query + Zustand (web) · bare React Native (mobile) · Vitest (unit / integration /
  invariants projects).
- **Deliberate deviation**: raw `pg` + hand-written SQL migration runner instead of an ORM, because the
  schema is raw-SQL-shaped (bytea ops, bigserial seq, GIN/partial/adjacency indexes, append-only
  triggers) and the self-host story stays simpler.
- **Shared core, thin shells**: new client logic belongs in shared packages, not duplicated per platform.
- **Ports before runtimes**: where a production runtime is deferred (object storage, search engine,
  isolate sandbox, IdP), build the port + a simple adapter; do not block the feature on the heavy runtime.

## Security, Privacy & Operability Requirements

- Authentication is real at the boundary: the dev header stand-in (`x-account-id`/`x-workspace-id`/
  `x-role`) is isolated behind a single principal-resolution function and MUST be swappable without
  touching routes. Roles load from membership, not from a client-supplied header, once real auth lands.
- Unsafe and public surfaces (intake, guest, public API) require rate limiting, abuse controls, and a
  token mechanism distinct from a logged-in principal before they ship.
- Durable state is durable: conflict inboxes, notification queues, and rate-limit counters must use a
  persistent / shared store before being trusted beyond a single instance.
- Observability is not optional for shippable services: structured logging with request ids, and a
  metrics surface.

## Development Workflow & Quality Gates

- **Branch-per-feature**, gate-green, merge `--no-ff`. The gate is hard: `pnpm turbo run typecheck lint
  build` plus the Vitest `unit` + `integration` + `invariants` projects.
- **Invariant-first**: every feature ships at least one named safety-invariant test proving the property
  it claims. DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.
- **Adversarial review on risky slices**: auth, authorization, idempotency, offline replay, CRDT
  convergence, sandbox isolation, and append-only paths get a focused red-team pass — invariant suites
  alone are not sufficient sign-off for these.
- **Spec-driven**: features are specified (spec.md), planned (plan.md), and broken into dependency-ordered
  tasks (tasks.md) before implementation; specs trace to the gap analysis and PRD/roadmap sections.

## Governance

This constitution supersedes other practices. Any deviation is flagged explicitly in the plan's
Complexity Tracking with justification and the rejected simpler alternative. Amendments are documented
here with a version bump and date. All reviews verify compliance; complexity must be justified, never
assumed.

**Version**: 1.0.0 | **Ratified**: 2026-06-20 | **Last Amended**: 2026-06-20
