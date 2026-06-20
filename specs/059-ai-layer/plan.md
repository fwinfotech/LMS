# Implementation Plan: AI Layer — NL→NovaQL, Copilot & Grounded Narratives

**Branch**: `059-ai-layer` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/059-ai-layer/spec.md`

## Summary

Deliver an AI layer where the model **only proposes or narrates** and every deterministic engine NovaFlow
already owns stays the source of truth. A new framework-agnostic `@novaflow/ai` domain package holds seven
capabilities — (1) NL→NovaQL compilation via constrained Anthropic tool-use with the existing parser as a
free correctness oracle, (2) grounded standup/digest narration over the temporal op-log + audit + forecasting,
(3) a Graph-RAG copilot that retrieves by edge-walk, (4) a smart dependency suggester filtered by the Tarjan
cycle pre-check, (5) an AI conflict-card resolver bounded to candidate ops, (6) an NL→workflow author whose
output runs only in the quota-bound sandbox, and (7) slip-radar narratives validated by re-running CPM/Monte-Carlo.
The Anthropic provider sits behind a `ModelPort` so it is stubbable in tests and swappable in deployment; model
tier (`claude-opus-4-8` / `claude-sonnet-4-6` / `claude-haiku-4-5`) is config-driven. New `/v1/ai/*` and
`/v1/query/nl` routes mount on the existing Fastify sync-server, reuse `requirePrincipal` for server-side authz,
return the standard `{ data, meta }` envelope with machine-readable codes (never a 500), and persist usage/quota
counters durably in Postgres. The web app gains thin React affordances (NL query mode, digest view, suggestion
panel, copilot panel, conflict-card proposal action, workflow-author dialog, slip-radar narrative) wired through
`@novaflow/api-client`.

## Technical Context

**Language/Version**: TypeScript 5.x, `strict` mode everywhere (Node 20+ for the sync-server; React 19 for web).

**Primary Dependencies**:
- Existing domain packages (extended/consumed, not forked): `@novaflow/novaql` (parser/executor as the oracle),
  `@novaflow/graph-core` (`computeImpact`/Tarjan cycle check, `GraphService` for edge creation),
  `@novaflow/temporal` (`TemporalService`, op-log diffs), `@novaflow/audit` (`AuditService`, append-only ledger),
  `@novaflow/forecasting` (`monteCarloCompletion`, CPM/cycle-time stats), `@novaflow/conflicts`
  (`ConflictService`, Lamport-ordered candidates), `@novaflow/crdt` (`CrdtService` op path),
  `@novaflow/workflow-engine` (`WorkflowRunner`, `Quotas`, `EgressPolicy` sandbox), `@novaflow/permissions`
  (`PolicyService`), `@novaflow/notifications` (digest delivery), `@novaflow/database` (`Pool`, migration runner).
- New: `@novaflow/ai` (this epic). The only new third-party runtime dependency is the Anthropic SDK
  (`@anthropic-ai/sdk`), confined to a single adapter behind `ModelPort`; the domain depends on the port only.
- Boundary validation via Zod/JSON-schema for tool-use AST and request bodies (consistent with existing routes).

**Storage**: PostgreSQL via raw `pg` + the hand-written inline SQL migration runner
(`packages/database/src/migrations.ts`, applied by `migrate.ts`). New tables added as appended migrations:
`ai_usage` (durable per-principal/per-workspace rate-limit + cost/metering counter) and optional `narratives`
(persisted `Narrative` artifacts + `cites` rows). All carry `workspace_id`. Nodes/edges/`crdt_ops`/`audit_log`
remain the authoritative graph; AI proposals materialize only through `graph-core` (edges), `crdt` (ops), the
sandbox (workflows), or `audit` — never by direct AI write.

**Testing**: Vitest with the project's three projects — `unit` (compiler/citation-validator/tier-selector pure
logic, stubbed `ModelPort`), `integration` (routes against a real Postgres pool, DB-backed tests skip cleanly
when `TEST_DATABASE_URL` is unset), and `invariants` (the named safety properties below). The model is always
stubbed/recorded in tests — no live Anthropic calls in the gate.

**Target Platform**: Linux/Node server (`apps/sync-server`); web SPA (React 19 + Vite, `apps/web`); React Native
mobile reachability only (`apps/mobile`) — deep mobile UX deferred to epic 061.

**Project Type**: Web application + shared domain package (monorepo: backend sync-server + web frontend + shared
`packages/*`), per the locked stack.

**Performance Goals**: AI endpoints respond within a configured per-tier time budget or return `AI_UNAVAILABLE`
(no hang). NL→NovaQL compilation targets ≥90% first-attempt parse on the benchmark set (SC-001). Deterministic
oracle steps (parse, cycle check, engine re-run, citation validation) add bounded, sub-100ms overhead on top of
the model latency for typical graphs.

**Constraints**: Never a 500 on bad input or model failure (Art. IX) — all failures map to machine-readable 4xx
codes (`PARSE_ERROR`, `AI_UNAVAILABLE`, `AI_INVALID_OUTPUT`, `INSUFFICIENT_GROUNDING`, `RATE_LIMITED`). The model
holds no authority: every output passes a deterministic oracle and every emitted citation is validated against a
closed input/result set before reaching the user. Workspace/permission scoping is applied **after** retrieval so
prompt-injected node content cannot escalate. Rate-limit/usage state is durable (survives restart), not in-memory.
The Anthropic adapter is the only place infra leaks in; the domain has no infrastructure dependency.

**Scale/Scope**: Seven user stories (2×P1, 3×P2, 2×P3), one new package, ~8 new endpoints under `/v1/ai/*` plus
`/v1/query/nl`, two new tables, ~7 thin web affordances. ~40 functional requirements, 9 success criteria.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How this epic honors it |
|-----------|--------|--------------------------|
| **I. Graph integrity & invariants** | **PASS** | No new model — AI emits proposals over existing nodes/edges. Every dependency suggestion runs `computeImpact`'s Tarjan cycle check (graph-core) and is dropped if cyclic; accept re-validates via `GraphService.createEdge`. Named invariant tests below (cycle-safe suggestions, citation-set closure). |
| **II. Multi-tenancy — workspace isolation** | **PASS** | All AI work runs under `principal.workspaceId` from `requirePrincipal`; NovaQL executes through the existing workspace-scoped executor; retrieval is workspace-filtered after the edge-walk; `ai_usage`/`narratives` carry `workspace_id`. Invariant test asserts zero cross-workspace nodes/ids in any answer, citation, or suggestion. |
| **III. Authorization — node/edge RBAC** | **PASS** | The server is the sole authority: AI reads the server-resolved principal/role (not client claims) and runs NovaQL/retrieval under the caller's permissions, so AI can never return nodes the caller could not query directly. State-changing accepts go through the normal authorized write paths (`PolicyService.assertCan`). |
| **IV. CRDT correctness** | **PASS** | The conflict resolver proposes only; a confirmed value is written as a new CRDT op via the existing op endpoint/`CrdtService` (LWW register), so deterministic, order-independent merge stays the source of truth. The AI never invents ops by hand. |
| **V. Temporal & append-only** | **PASS** | Digests read (never mutate) the append-only `crdt_ops`/`audit_log` via `TemporalService`/`AuditService`. Every AI-driven state change writes one append-only audit entry attributed to the confirming human. Citations may resolve to versions/audit rows. |
| **VI. Idempotency & exactly-once** | **PASS** | Accept-a-suggestion and confirm-a-resolution are unsafe writes carrying `Idempotency-Key` (reusing existing idempotency middleware), so a retried confirmation produces exactly one edge/op/audit entry. |
| **VII. Sandbox & egress safety** | **PASS** | The workflow author emits config only; approved configs execute exclusively through the existing `WorkflowRunner` under its `Quotas` + deny-by-default `EgressPolicy`. The AI layer gains no execution privileges and shares no untrusted code on the API event loop. |
| **VIII. Privacy & E2EE** | **PASS** | AI grounding operates only over data the caller may see; an E2EE project (server-blind content) yields no server-side AI grounding for that content (insufficient-grounding result), consistent with the §6.4 feature matrix. Cited nodes that were crypto-shredded degrade to "unavailable". |
| **IX. API & error discipline** | **PASS** | New routes use `/v1`, the `{ data, meta }` envelope, machine-readable codes via the existing `errorEnvelope`/error handler, precise `PARSE_ERROR` (line/col) from the parser, and never a 500 for bad input or model failure. |
| **X. Clean / hexagonal architecture** | **PASS** | All AI logic lives in framework-agnostic `@novaflow/ai`; the Anthropic runtime sits behind `ModelPort` (port-before-runtime); web/mobile reuse `@novaflow/api-client` + thin React presentation. Strict TS, Zod/JSON-schema boundary validation. |

**Security/durability/observability requirements (constitution §Security & §Operability):** PASS — rate-limit
+ usage counters are durable in `ai_usage` (not in-memory); structured logs with request ids and a metrics surface
(latency, token/cost, model tier, success/failure, citation-drop counts) wrap every AI invocation. AI endpoints
are an unsafe/abuse-prone surface → per-principal rate limiting enforced server-side before the model call.

**Adversarial-review slices (constitution §Quality Gates):** this epic touches authorization, CRDT convergence,
and sandbox isolation → those slices (workspace/permission leakage, conflict-op application, workflow execution)
get a focused red-team pass beyond the invariant suites, including a prompt-injection corpus.

*No Complexity Tracking entries required — see below.*

## Project Structure

### Documentation (this feature)

```text
specs/059-ai-layer/
├── plan.md              # This file (/speckit-plan output)
├── spec.md              # Already written
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output (/speckit-plan)
├── quickstart.md        # Phase 1 output (/speckit-plan)
├── contracts/           # Phase 1 output — OpenAPI-style request/response + AST tool-use JSON schema
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/ai/                                  # NEW — @novaflow/ai (framework-agnostic domain)
├── package.json                              # deps: novaql, graph-core, temporal, audit, forecasting,
│                                             #   conflicts, crdt, workflow-engine, permissions, shared-kernel
├── tsconfig.json · tsup.config.ts
└── src/
    ├── index.ts                              # barrel exports
    ├── ports/
    │   └── model-port.ts                     # ModelPort interface (complete/tool-use), tier→model map
    ├── adapters/
    │   └── anthropic-model-adapter.ts        # ONLY place @anthropic-ai/sdk is imported
    ├── tiers/
    │   └── model-tier.ts                      # task-tier→Claude model id config (opus/sonnet/haiku), swappable
    ├── grounding/
    │   ├── citation-set.ts                   # closed evidence set + validateCitation (rejects hallucinated ids)
    │   └── citation-set.unit.test.ts
    ├── nl-query/
    │   ├── ast-schema.ts                     # constrained tool-use JSON schema mirroring novaql AST (closed grammar)
    │   ├── compiler.ts                       # NL→tool-use→AST; parser-as-oracle; PARSE_ERROR on failure
    │   ├── compiler.unit.test.ts
    │   └── compiler.invariant.test.ts        # INV: emitted query always parses or yields a 4xx PARSE_ERROR (never 500)
    ├── narrative/
    │   ├── verified-diff.ts                  # build closed diff set from temporal + audit + forecasting
    │   ├── digest.ts                         # narrate verified diffs; drop unciteable claims
    │   ├── slip-radar.ts                     # narrate CPM/Monte-Carlo; re-run engine to validate each claim
    │   ├── digest.unit.test.ts
    │   └── narrative-citations.invariant.test.ts  # INV: every claim cites an in-set record; 0 fabrications
    ├── suggest/
    │   ├── dependency-suggester.ts           # similarity candidates → Tarjan filter → proposals only
    │   └── dependency-suggester.invariant.test.ts # INV: returned suggestions are cycle-safe; 0 side-effect edges
    ├── copilot/
    │   ├── edge-walk-retrieval.ts            # graph-RAG retrieval via blocks/depends_on/part_of edge-walk
    │   ├── copilot.ts                        # answer + node-id citations; route figures through nl-query
    │   └── copilot.unit.test.ts
    ├── conflict/
    │   ├── conflict-resolver.ts              # propose merged scalar from Lamport ops; bounded to candidates
    │   └── conflict-resolver.unit.test.ts
    ├── workflow-author/
    │   ├── workflow-author.ts                # NL→workflow config; validate vs schema; "cannot author" result
    │   └── workflow-author.unit.test.ts
    └── usage/
        └── usage-port.ts                     # durable per-principal usage/quota counter port

apps/sync-server/src/
├── routes.ts                                 # EXTEND — register the new AI router
├── ai-routes.ts                              # NEW — POST /v1/query/nl, /v1/ai/digest, /v1/ai/slip-radar,
│                                             #   /v1/ai/copilot, /v1/ai/suggest/dependencies,
│                                             #   /v1/ai/conflicts/:id/proposal, /v1/ai/workflows/author
├── ai-rate-limit.ts                          # NEW — per-principal durable limiter over ai_usage (Pg)
├── pg-usage-store.ts                         # NEW — UsagePort adapter (durable counter, survives restart)
├── errors.ts                                 # EXTEND — register AI_* / RATE_LIMITED / INSUFFICIENT_GROUNDING codes
├── ai-routes.integration.test.ts            # NEW — envelope, 4xx-not-500, scoping, citation dereference
├── ai-tenant-scope.invariant.test.ts        # NEW — INV: no cross-workspace node/id in any AI output
└── ai-authz.invariant.test.ts               # NEW — INV: AI never returns nodes caller cannot query directly

packages/database/src/
└── migrations.ts                             # EXTEND — append AI_USAGE (durable rate-limit/cost counter) and
                                              #   optional NARRATIVES (+ cites) migrations; all carry workspace_id

packages/api-client/src/
├── client.ts                                 # EXTEND — typed methods for the new AI endpoints
├── types.ts                                  # EXTEND — AI request/response + error code types
└── ai.unit.test.ts                           # NEW — error-code mapping ({error:{code}} → typed errors)

apps/web/src/
├── components/
│   ├── query-console.tsx                     # EXTEND — NL mode (shows compiled NovaQL for transparency)
│   ├── conflict-card.tsx                     # EXTEND — "Propose resolution" action (confirm→CRDT op path)
│   ├── ai-digest-view.tsx                    # NEW — digest/standup with dereferenceable citations
│   ├── copilot-panel.tsx                     # NEW — graph-RAG copilot with deep-link citations
│   ├── dependency-suggestions.tsx            # NEW — cycle-safe suggestion list; accept→edge create
│   ├── workflow-author-dialog.tsx            # NEW — review/edit authored config; approve to register
│   ├── slip-radar-narrative.tsx              # NEW — engine-validated risk narrative
│   └── error-boundary.tsx                    # REUSE — AI failures render a banner, never blank-screen
└── hooks/
    └── use-ai.ts                             # NEW — TanStack Query hooks over api-client AI methods

apps/mobile/                                  # reachability-only entry points (deep UX deferred to epic 061)
```

**Structure Decision**: Web-application + shared-domain layout from the locked stack. The seven capabilities are
a cohesive bounded context, so they live in **one new package `@novaflow/ai`** with the Anthropic runtime isolated
behind `ModelPort` (Art. X, ports-before-runtimes). The package is **created**; everything it leans on is
**extended/consumed, not reimplemented**: `novaql` (oracle), `graph-core` (cycle check + edge creation),
`temporal`/`audit`/`forecasting` (verified inputs), `conflicts`/`crdt` (resolution path), `workflow-engine`
(sandbox), `permissions` (authz). The sync-server gains a dedicated `ai-routes.ts` router (mounted from the
existing `routes.ts`) plus a durable Pg-backed rate limiter; the database package gains appended migrations; the
web app gains thin React affordances wired through `@novaflow/api-client`. No existing route or domain package is
forked.

## Complexity Tracking

> No constitutional deviations. The single new package and the new third-party Anthropic SDK dependency are both
> required by the epic scope and are confined per Principle X (domain logic in `@novaflow/ai`; the SDK touches only
> `adapters/anthropic-model-adapter.ts` behind `ModelPort`). No simpler alternative (e.g., inlining AI calls in
> routes, or calling Anthropic from multiple call sites) would preserve the swappable-runtime and
> testable-without-network boundaries, so this table is intentionally empty.
