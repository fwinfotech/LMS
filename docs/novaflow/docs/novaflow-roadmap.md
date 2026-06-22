# NovaFlow — Build Roadmap & Constitution

Derived from `NovaFlow-PRD.md` v2.0 (2026-06-15). This is the ordered, dependency-aware plan executed
by the overnight build loop. Source of truth for what ships and in what order. Progress is recorded in
git history (`--no-ff` merge per feature) and the build-progress memory.

> **Scope honesty.** The PRD is a multi-year platform. This run builds the *testable core* deeply and
> green, merging each slice with safety invariants, and scope-flags the rest (see §"Deferred" below and
> the morning report). Nothing is silently skipped.

---

## Constitution (cross-cutting non-negotiables every feature inherits)

1. **Graph integrity & invariants.** Nodes/edges are the only model; a node lives in many contexts via
   edges, never by duplication (PRD §6.1). Aggregates protect their own rules; each feature proves ≥1
   safety property with a named invariant test.
2. **Multi-tenancy (workspace isolation).** Every row carries `workspace_id`. Workspace context is
   explicit in the application layer, never inferred. Data from workspace A is never reachable from B.
3. **Authorization (node/edge RBAC).** No protected action without a role; resource-ownership checks; a
   lower role cannot perform a higher-privileged action; a shared view cannot leak nodes the sharer
   can't see (PRD §6.3, §11).
4. **CRDT correctness.** Collaborative content via Yjs ops; scalars via LWW register (Lamport ts,
   server-seq tiebreak); sets via add-wins observed-remove. Merges are deterministic; unresolvable
   scalar intents produce exactly one Conflict Card with an owner and an audit entry (PRD §5.3, §6.6–6.7).
5. **Temporal / append-only.** `crdt_ops` and `audit_log` are append-only (DB triggers block UPDATE/
   DELETE); history is the source of truth for time-travel. Restores are new ops, never destructive
   overwrites (PRD §7, §11).
6. **Idempotency / exactly-once.** Unsafe writes (enroll-style links, connector sync, webhooks, payments)
   carry a natural key with a unique constraint; a retried write produces exactly one effect (PRD §6.5,
   §8).
7. **Sandbox safety.** Workflow/connector code runs under hard quotas (CPU, wall-clock, memory, external
   calls); network egress is deny-by-default behind an admin allow-list; runaways are killed and
   quarantined (PRD §8.3).
8. **Privacy & E2EE.** E2EE projects disable server features per the §6.4 matrix and the UI states the
   tradeoff at enable time. Erasure coexists with append-only audit via crypto-shred/pseudonymize.
9. **API & errors.** Machine-readable error codes, `{ data, meta }` envelope, `/v1` versioning,
   `Idempotency-Key` on unsafe writes, precise parser errors (line/col) never a 500 (PRD §6.1).
10. **Clean/hexagonal.** Domain has no infrastructure; cross-module extension via ports/registries, never
    a back-edge. Strict TS, boundary validation (Zod), tested, gated.

---

## Stack (PRD §3, locked)

TypeScript strict everywhere · pnpm workspaces + Turborepo · Fastify + `ws` sync-server (Node) ·
PostgreSQL (raw `nodes`/`edges`/`crdt_ops`/`crdt_snapshots`, jsonb + bytea, adjacency + GIN + partial
indexes) · Yjs behind a `@novaflow/crdt` adapter · React + Vite + TanStack Query + Zustand (web) ·
Vitest (unit + integration projects). Deferred infra: Tauri, RN/Expo, Meilisearch, Deno isolates,
MinIO/S3, K8s/Helm (interfaces/ports built; runtime deferred — see Deferred).

**Deviation from skill default (flagged):** raw `pg` + a hand-written SQL migration runner instead of
Prisma, because §5.2 is raw-SQL-shaped (bytea ops, bigserial seq, GIN/partial/adjacency indexes,
append-only triggers) and the self-host story stays simpler. The skill's loop/gate/invariants are
unchanged.

---

## Roadmap (execute top to bottom; gates are hard)

### Bootstrap (implicit dependency of everything)
| # | Branch | Implements | Articles | Gate / depends-on |
|---|--------|-----------|----------|-------------------|
| 000 | 000-monorepo-tooling | Turborepo, pnpm ws, tsconfig base, eslint+import-sort, prettier, vitest (unit+integration projects), gate scripts | 9,10 | — |
| 001 | 001-database-foundation | `@novaflow/database`: pg pool, SQL migration runner, schema (workspaces, accounts, nodes, edges, crdt_ops, crdt_snapshots, audit_log), adjacency/GIN/partial indexes, append-only triggers, test harness (reset + `hasTestDb`) | 1,2,5,6 | dep 000 |
| 002 | 002-shared-kernel | `@novaflow/shared-kernel`: UUIDv7, domain error taxonomy→HTTP map, Result, Clock port, Lamport clock, `{data,meta}` envelope, error codes | 9,10 | dep 000 |
| 003 | 003-api-platform | `apps/sync-server` Fastify bootstrap: error filter, request context (principal/workspace), Idempotency-Key middleware, rate-limit, health, `/v1` | 2,3,6,9 | dep 001,002 |

### Core platform (PRD §5–§6)
| # | Branch | Implements | Articles | Gate / depends-on |
|---|--------|-----------|----------|-------------------|
| 004 | 004-graph-core | `@novaflow/graph-core`: Node/Edge aggregates, type registry + JSON-schema validation, repo port + pg adapter, bidirectional adjacency traversal, impact analysis (up/down, cycle marking) | 1,2,3 | **GATE: tenant-isolation invariant** · dep 001,002 |
| 005 | 005-novaql | `@novaflow/novaql`: lexer, parser (line/col errors), AST, planner→pg, executor; `me()`/`now()`, filter/sort/limit/traverse/aggregate | 1,9 | dep 004 |
| 006 | 006-crdt-core | `@novaflow/crdt`: op model, LWW register, add-wins OR-set, op-log append + snapshot, reconstruct=snapshot+replay, GC (version-vector ack) | 4,5 | dep 001,002 |
| 007 | 007-sync-rest | sync-server REST CRUD (nodes/edges/link) + NovaQL query endpoint, wired to graph-core + crdt-core | 2,3,6,9 | dep 003,004,005,006 |
| 008 | 008-realtime-collab | WebSocket CRDT rooms over op-log, awareness/presence, reconnect-safe replay | 4 | dep 006,007 |
| 009 | 009-permissions | `@novaflow/permissions`: node/edge RBAC, roles, effective-permission eval, policy service, share-scope guard | 3 | **GATE: authz invariant** · dep 004 |
| 010 | 010-offline-conflict | deterministic merge + Conflict Card generation + resolution audit | 4,5 | dep 006,009 |

### Temporal, automation, productivity (PRD §7–§9)
| # | Branch | Implements | Articles | Gate / depends-on |
|---|--------|-----------|----------|-------------------|
| 011 | 011-temporal-graph | as-of queries, diff, replay/restore-as-op | 5 | dep 006,005 |
| 012 | 012-workflow-engine | rule model, triggers, sandbox executor w/ hard quotas, egress allow-list, runaway kill+quarantine, structured logs | 6,7 | **GATE: sandbox-quota invariant** · dep 003 |
| 013 | 013-critical-path | `@novaflow/scheduling`: CPM over deps+estimates, slip-risk flag | 1 | dep 004 |
| 014 | 014-forecasting | `@novaflow/forecasting`: Monte Carlo P50/P85, CFD, cycle-time, throughput, aging WIP (pure, seeded RNG) | 1 | dep 002 |
| 015 | 015-notifications | `@novaflow/notifications`: rule engine — batching, digests, quiet hours, routing, "why fired" trace | 9 | dep 002 |
| 016 | 016-productivity | My Day, Focus/Pomodoro log, wrap-up private journal, WIP-limit warn, celebrations | 2,3 | dep 004,009 |

### Ecosystem, enterprise, web (PRD §6.5, §8.5, §9.3–9.4, §11)
| # | Branch | Implements | Articles | Gate / depends-on |
|---|--------|-----------|----------|-------------------|
| 017 | 017-connectors-sdk | `@novaflow/connectors-sdk` + GitHub connector + Unified Inbox + quota pause/alert | 6,7 | dep 003,004 |
| 018 | 018-intake-portals | public intake forms → mapped nodes (+ optional workflow); guest portal scoped read+comment | 3,6 | dep 004,009,012 |
| 019 | 019-audit-enterprise | `@novaflow/audit` append-only hash-chain log; effective-permission preview API; SSO/SCIM port (interface) | 3,5,8 | **GATE: append-only invariant** · dep 001,009 |
| 020 | 020-marketplace-governance | package signing + verify, static-scan gate, publisher allow-list, declared-egress display | 7 | dep 012 |
| 021 | 021-web-foundation | `apps/web` React+Vite, `@novaflow/api-client`, auth bridge, list/board view | 3,9,10 | dep 007,009 |
| 022 | 022-view-blocks | `@novaflow/view-blocks`: Kanban, Table, Calendar, Timeline; dashboard canvas; inter-block selection; public share | 3 | dep 021,005 |

### Deferred to follow-ups (interfaces/ports may exist; runtime not built overnight)
WebRTC audio/video huddles (activity-event log only) · Tauri desktop & RN/Expo mobile packaging ·
live Slack/Calendar/Figma/Jira/Zendesk/Salesforce connectors (SDK + GitHub only) · production Deno-isolate
sandbox (in-process quota'd executor instead) · SAML/OIDC/SCIM live IdP (port only) · Meilisearch cluster
(search port + in-memory adapter) · full E2EE crypto (feature-matrix gating only) · Monte-Carlo p95 perf
tuning to 1M nodes (correctness first). All listed in the morning report.
