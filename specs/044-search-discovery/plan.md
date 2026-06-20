# Implementation Plan: Search & Discovery

**Branch**: `044-search-discovery` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/044-search-discovery/spec.md`

## Summary

Close the discovery dead-end: today the inspector (`/inspect`, `node-inspector.tsx`) is unreachable
without already knowing a node's UUID, so the graph is undiscoverable from the surface. This epic
introduces a hexagonal **`SearchPort`** in a new domain package, with two adapters that satisfy one
contract — an **in-memory** adapter (tests) and a **Postgres full-text** adapter (`tsvector` + GIN on a
generated title vector). It exposes a single `/v1` find-by-title endpoint returning `{ id, type, title }`
node summaries (so the inspector can be opened without a UUID), and wires two web surfaces against the
shared service via `@novaflow/api-client`: an always-available **search box** and a keyboard-driven
**command palette**. NovaQL's existing `contains`→`ILIKE` path (planner.ts:60-63) is preserved as the
in-query filter; the new indexed service is the primary discovery path. The named safety invariant —
**search workspace-and-read isolation** — is enforced in the port contract and proven by a dedicated
invariant test that both adapters must pass.

## Technical Context

**Language/Version**: TypeScript (strict) across all packages and apps; Node for the sync-server.

**Primary Dependencies**: Fastify + `ws` sync-server (`apps/sync-server`); raw `pg` + the hand-written SQL
migration runner (`packages/database`, `migrations.ts` inline-SQL constants applied by `migrate.ts`);
existing domain packages `@novaflow/graph-core`, `@novaflow/novaql`, `@novaflow/permissions`,
`@novaflow/shared-kernel` (`envelope`, machine-readable errors); React 19 + Vite + TanStack Query +
Zustand (`apps/web`); `@novaflow/api-client` as the shared client. New domain package `@novaflow/search`.

**Storage**: PostgreSQL. Searchable subject is the existing `nodes` table (`id`, `workspace_id`, `type`,
`properties` jsonb, `deleted` timestamptz — no dedicated title column; title lives in
`properties.title`). The Postgres adapter adds a derived `tsvector` over `properties->>'title'` plus a
GIN index via a new migration, alongside the existing `nodes_properties_gin` / `nodes_live_idx` indexes.

**Testing**: Vitest with the three configured projects (`vitest.config.ts`): `unit` (`*.unit.test.ts`),
`integration` (`*.integration.test.ts`), `invariants` (`*.invariant.test.ts`), discovered under
`{packages,apps}/*/src/**`. DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Target Platform**: Linux/Node server (sync-server) + modern browser SPA (`apps/web`). Mobile
(`apps/mobile`) is out of scope for this epic's UI; the port/endpoint may be consumed there later.

**Project Type**: Monorepo (pnpm workspaces + Turborepo) — web frontend + Node API service + shared
domain packages. This epic adds one domain package, one migration, one route, one client method, and two
web components.

**Performance Goals**: First page of ranked results within 300 ms at the service boundary for a workspace
of ≥10,000 live nodes (SC-002), served by the GIN-indexed `tsvector` lookup; web surfaces update live as
the user types without a full page reload.

**Constraints**: No 5xx for any bad search input — empty/whitespace, oversized, or full-text special
characters return a typed error or an empty success result (FR-013/014, SC-006). Term treated as literal
user text (no FTS-operator injection). Results bounded/paginated; a page past the last returns an empty
page, not an error. Strict TS, Zod/JSON-schema boundary validation on the route. UI never blank-screens.

**Scale/Scope**: Title-only search over a single workspace's nodes; default page size with limit/offset
pagination. Postgres is the only production adapter shipped; Meilisearch and pgvector are explicitly later
adapters behind the same port and out of scope here.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — **PASS.** Every adapter query is scoped
  by `workspace_id` taken from the resolved principal (`requirePrincipal`), never inferred. The route
  passes only `p.workspaceId`; the in-memory adapter filters by the same key. The named safety invariant
  (search workspace-and-read isolation) has a dedicated invariant test asserting a workspace-A search
  never returns a workspace-B node (FR-006, SC-003).
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — **PASS.** The route asserts a read
  capability via the existing `PolicyService` before invoking the port, and results are filtered to nodes
  the principal may read so search cannot become a side channel that reveals hidden nodes (FR-008,
  SC-003). The server stays the sole authority; the web client's role only drives affordances. This epic
  inherits the existing principal-resolution (`guards.ts` / `context.ts`) and does not change the auth
  model.
- **V. Temporal & append-only (NON-NEGOTIABLE)** — **PASS.** Search is read-only and writes nothing to
  `crdt_ops` / `audit_log`. The derived `tsvector` is a generated/maintained column on the mutable `nodes`
  table (not an append-only log), so it never conflicts with the append-only triggers; soft-deleted
  nodes (`deleted IS NOT NULL`) are excluded from every result (FR-007, SC-004).
- **VI. Idempotency & exactly-once** — **PASS (N/A by design).** Search is a safe, read-only operation; it
  carries no `Idempotency-Key` and produces no side effects, so the idempotency discipline does not apply.
- **VII. Sandbox & egress safety** — **PASS (N/A for shipped scope).** The Postgres adapter runs no
  untrusted code and makes no external egress. Future Meilisearch/pgvector adapters that add egress are
  out of scope; when added they inherit the deny-by-default egress rule, and the spec already requires a
  typed error + Postgres fallback when an external engine is unreachable (Edge Cases / Assumptions).
- **IX. API & error discipline** — **PASS.** The endpoint returns the `{ data, meta }` envelope via
  `@novaflow/shared-kernel`, uses `/v1` versioning, and maps every bad-input case to a machine-readable
  error code — never a 500 (FR-014/015, SC-006). The web client unwraps `.data`, maps `{ error: { code } }`
  to typed errors, and renders an inline error/empty state instead of blank-screening (FR-020).
- **X. Clean / hexagonal architecture** — **PASS.** `SearchPort` lives in the new `@novaflow/search`
  domain package with no infrastructure dependency; the Postgres and in-memory adapters implement it.
  Routes, the NovaQL planner, and web components depend only on the port abstraction / client method,
  never on a concrete adapter, so Meilisearch/pgvector can be swapped in without touching those layers
  (FR-004, SC-008). A port-isolation invariant test asserts no concrete-adapter import leaks into routes,
  NovaQL, or client code. Shared client logic lives in `@novaflow/api-client`; React components stay thin.
- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — **PASS.** No new node or edge type is introduced;
  discovery is over node titles, not relationships. The feature states its guarding invariant (search
  workspace-and-read isolation) with a named invariant test, satisfying the trust-spine requirement.
- **Stack constraints / "ports before runtimes"** — **PASS.** The heavy production search runtimes
  (Meilisearch, pgvector) are deferred; this epic ships the port plus a simple Postgres adapter, exactly
  as the constitution prescribes, without blocking on the heavy runtime.

No constitution violations. Complexity Tracking is intentionally empty.

## Project Structure

### Documentation (this feature)

```text
specs/044-search-discovery/
├── plan.md              # This file (/speckit-plan command output)
├── spec.md              # Feature specification (already written)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/search/                                  # NEW domain package @novaflow/search
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                                  # public exports (port + adapters + types)
    ├── port.ts                                   # SearchPort interface, SearchQuery/SearchHit/SearchResult types, error codes
    ├── normalize.ts                              # term sanitize/normalize (case + accent fold, literal-text, max-length)
    ├── normalize.unit.test.ts                    # NEW unit: empty/whitespace, oversized, FTS special chars stay literal
    ├── in-memory-adapter.ts                      # NEW in-memory SearchPort (tests + contract proof)
    ├── pg-adapter.ts                             # NEW Postgres tsvector+GIN SearchPort adapter (raw pg)
    ├── pg-adapter.integration.test.ts            # NEW integration: ranking, scoping, soft-delete (skips w/o TEST_DATABASE_URL)
    ├── search-port.contract.unit.test.ts         # NEW shared contract suite run against in-memory adapter
    ├── search-isolation.invariant.test.ts        # NEW NAMED INVARIANT: workspace + read isolation + soft-delete exclusion
    └── port-isolation.invariant.test.ts          # NEW INVARIANT: no concrete-adapter import in routes/NovaQL/client layers

packages/database/src/
└── migrations.ts                                 # EXTEND: append migration 0004_node_title_search
                                                  #   (tsvector over properties->>'title' + GIN index on nodes)

apps/sync-server/src/
├── routes.ts                                     # EXTEND: instantiate SearchService(PgSearchAdapter); mount GET /v1/search
├── routes.search.integration.test.ts            # NEW integration: endpoint envelope, scoping, bad-input → typed error not 500
└── guards.ts                                     # REUSE: requirePrincipal / policyPrincipal (unchanged)

packages/api-client/src/
├── client.ts                                     # EXTEND: NovaFlowClient.search(term, opts) → GET /v1/search
├── types.ts                                      # EXTEND: SearchHit / SearchResult transport types
└── client.unit.test.ts                           # EXTEND: search() path, query encoding, error mapping

apps/web/src/
├── hooks/
│   ├── use-search.ts                             # NEW TanStack Query hook over api-client.search (workspace-keyed)
│   └── use-search.unit.test.ts                   # NEW unit: debounce/clear, empty term short-circuit, error state
├── components/
│   ├── search-box.tsx                            # NEW always-available free-text search box surface
│   ├── search-box.unit.test.tsx                  # NEW unit: live results, clear, navigate-on-click, error banner
│   ├── command-palette.tsx                       # NEW keyboard-shortcut palette overlay (P2)
│   ├── command-palette.unit.test.tsx             # NEW unit: open/close, arrow nav, Enter navigate, Escape focus restore, empty state
│   ├── app-shell.tsx                             # EXTEND: mount search box + palette shortcut; navigate to node-inspector by id
│   └── node-inspector.tsx                        # REUSE: opened by id from a search hit (no UUID typed by hand)
└── store/
    └── session.ts                                # REUSE: active workspace; search results purge on workspace switch
```

**Structure Decision**: Monorepo (pnpm workspaces + Turborepo). The search domain logic is isolated in a
**new** `packages/search` package so the `SearchPort` interface and both adapters live in a
framework-agnostic, infrastructure-free domain layer (Principle X), reusable by web and (later) mobile.
The Postgres index is added by **extending** the existing inline-SQL migration list in
`packages/database/src/migrations.ts` (a new `0004_node_title_search` migration), consistent with the
project's hand-written runner — no `.sql` files are introduced. The HTTP surface is added by
**extending** `apps/sync-server/src/routes.ts` (one new `GET /v1/search` handler wired to a
`SearchService` constructed with the Pg adapter, mirroring how `GraphService`/`NovaqlExecutor` are wired
today and reusing `requirePrincipal` + `PolicyService`). The shared client method is **added** to
`@novaflow/api-client`; the two web surfaces are **new** components plus a **new** hook, mounted by
**extending** `app-shell.tsx` and reusing the existing `node-inspector.tsx` and `session.ts` store.
NovaQL's `contains`→`ILIKE` planner path is left **unchanged**.

## Complexity Tracking

> No constitution violations identified; no deviations require justification. Section intentionally empty.
