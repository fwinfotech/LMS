# Implementation Plan: Views — Filters, Saved Views & Un-hardcoded Collections

**Branch**: `045-views-filters-saved` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/045-views-filters-saved/spec.md`

## Summary

Epic 045 exposes three pieces of machinery that are already built and tested but have no consumer, and removes one hardcode. The NovaQL `parser→planner→executor` path already runs end-to-end behind `POST /v1/query`, and the parser already resolves the six target collections (`tasks/epics/docs/goals/people/teams` → `Task/Epic/Doc/Goal/Person/Team` via `TYPE_ALIASES` in `packages/novaql/src/parser.ts`). The gaps are: (1) the web/mobile clients always call `client.query('tasks')` with no filter UI and a hardwired collection; (2) the immutable `SelectionModel` (`packages/view-blocks/src/selection.ts`) is imported by nothing; (3) the `RenderClause` AST node (`packages/novaql/src/ast.ts`) is parsed but never persisted or read back; (4) `ShareScope.forShare` (`packages/permissions/src/share-scope.ts`) is never invoked on a read path, and the `POST /v1/query` handler returns raw planner output **without applying `canReadNode` per row** — a latent leak the moment views become shareable.

Technical approach, sliced to match the spec's priorities:

- **P1 (filter + un-hardcode)** is almost entirely client + a thin shared package. Build a framework-agnostic **filter model** in `view-blocks` (UI-control → `Predicate[]` → NovaQL string, reusing `novaql` types — no parallel query engine), thread a `collection` parameter through `useNodes`/the view shell, and render a `<FilterBar>` + collection selector above all four layouts. `me()`/`now()` stay server-resolved (the handler already builds `ctx` from the principal). Add a **default `LIMIT`** in the planner so an empty filter cannot pull an unbounded set.
- **P2a (saved views)** persists a `View` **node** (same `nodes` table) carrying `collection` + NovaQL `query` + serialized `RenderClause`, created/updated/deleted through the existing `/v1/nodes` routes with an `Idempotency-Key`. Serialization/deserialization lives in `view-blocks` so web and mobile share it.
- **P2b (selection)** wires the existing `SelectionModel` into a Zustand slice and passes `selectedIds` + an `onSelect` toggle into board/table/timeline; `prune()` runs whenever the result set changes.
- **P3 (sharing)** adds a `shared_with` edge from the `View` node to a recipient principal/token and a `GET /v1/views/:id/resolve` read path that recomputes `ShareScope.forShare(sharer, policy, matchedNodes)` on every open, enforced server-side and workspace-scoped. The same per-row `canReadNode` enforcement is also retrofitted onto `POST /v1/query` (closing the latent leak for all reads, not just shares).

The server is the sole authority for filter resolution, `me()`, share-scope, and read enforcement; the client's role only drives which affordances render.

## Technical Context

**Language/Version**: TypeScript (strict) across all packages and apps; Node for the sync-server, browser for web, Hermes/JSC for React Native.

**Primary Dependencies**: Fastify + `ws` (sync-server); raw `pg` + the hand-written migration runner in `packages/database` (no ORM); React 19 + Vite + TanStack Query + Zustand (web); bare React Native (mobile); Zod / JSON-schema for boundary validation. Domain packages extended/used: `novaql` (parser/planner/executor/AST — `RenderClause`, `Predicate`, `Operator`), `view-blocks` (kanban/table/timeline/calendar + `SelectionModel`), `permissions` (`PolicyService.canReadNode`, `ShareScope.forShare`), `api-client` (`query`, node CRUD, `Idempotency-Key`), `graph-core` (node/edge repos), `shared-kernel` (`envelope`, error types).

**Storage**: PostgreSQL. Saved Views are rows in the existing `nodes` table (`type = 'View'`), shares are rows in the existing `edges` table (`type = 'shared_with'`) plus, for token links, a small new `view_shares` token table (durable, not in-memory). No new node/edge storage primitives — only an additive migration appended to `packages/database/src/migrations.ts`.

**Testing**: Vitest projects — `unit` (filter-model build/round-trip, selection ops, view (de)serialization), `integration` (query→render across collections against `TEST_DATABASE_URL`, saved-view CRUD, share resolve), `invariants` (named safety properties below). DB-backed tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Target Platform**: Linux/macOS Node server; modern-browser SPA (`apps/web`); bare React Native shell (`apps/mobile`) consuming the same shared packages.

**Project Type**: Web application + mobile + API over a shared-package monorepo (pnpm workspaces + Turborepo).

**Performance Goals**: A filtered query renders within one interaction cycle on a single-workspace dev dataset; filter changes debounce to at most one in-flight `POST /v1/query` per keystroke burst; cross-block selection reflects within one render cycle (SC-006).

**Constraints**: No 500 on bad input — invalid NovaQL surfaces a machine-readable code (+ parser line/col) inline, last good results retained (FR-008, FR-029); every view query bounded by an explicit or default `LIMIT` (FR-011); switching workspace purges cached view results (FR-010); shared client logic lives in framework-agnostic packages, never duplicated per platform (FR-030).

**Scale/Scope**: 24 layout×collection combinations (4 layouts × 6 collections, SC-001); v1 renderers `kanban|table|timeline|calendar` with `table` as the unknown-renderer fallback; ephemeral (non-persisted) selection only.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Status | How this epic honors it |
|-----------|--------|-------------------------|
| **I. Graph integrity & invariants** | PASS | Saved Views are first-class `View` **nodes**; shares are `shared_with` **edges** — no shadow store, no duplication. Named invariants ship for share-leak-proofing, selection-prune, idempotent save, and layout-independent filtering (see Tasks). |
| **II. Workspace isolation** | PASS | Every view query carries `workspace_id` (planner already injects `workspace_id = $1`); `View` nodes and `shared_with` edges are workspace-scoped; share resolution denies cross-workspace reach (FR-025); client purges cached results on workspace switch (FR-010, existing `useNodes` query key). Invariant test asserts a W1 share is unresolvable from W2. |
| **III. Authorization — node/edge RBAC** | PASS | Server is sole authority for filter/`me()`/share-scope/read enforcement (FR-028). **Gap closed here:** `POST /v1/query` currently returns planner rows without `canReadNode` — this plan applies per-row read enforcement on the query path and `ShareScope.forShare` on the share path. View mutation (edit/delete) gates on `created_by` ownership via `canModifyNode`. (Depends on 041 for the `created_by` column / real principal; until then the dev-header principal feeds the same enforcement point — see Complexity Tracking.) |
| **V. Temporal & append-only** | PASS | `View` nodes are ordinary nodes — created/updated/soft-deleted through existing node routes; `audit_log`/`crdt_ops` remain append-only and untouched. No new triggers; no destructive history. |
| **VI. Idempotency & exactly-once** | PASS | Saving a `View` is an unsafe write carrying a natural key + `Idempotency-Key`; a retried save yields exactly one `View` node (FR-018, SC-008), reusing the server's existing `idempotency.ts` path. The `shared_with` edge carries a natural key `(view_id, recipient)` with a unique constraint. |
| **IX. API & error discipline** | PASS | All surfaces use the `{ data, meta }` envelope and machine-readable error codes; invalid NovaQL returns the parser code + line/col, never a 500 (FR-008, FR-029, SC-007); a 401 from `me()` resolution triggers exactly one refresh+retry, never a loop (edge case). The UI renders an inline banner / empty state, never blank-screens. |
| **X. Clean / hexagonal architecture** | PASS | Filter-model build/parse, selection ops, and view (de)serialization live in framework-agnostic packages (`view-blocks`, `novaql`, `api-client`) reused by web + mobile (FR-030). React/RN components stay thin presentation. New cross-module reach (share resolution) goes through `PolicyService`/`ShareScope` ports, not a back-edge. Strict TS + boundary validation throughout. |
| IV. CRDT correctness | N/A | This epic touches no collaborative binary content; `View` node scalar edits follow standard scalar LWW merge (last-write-wins on `View` fields per the edge case), no hand-authored ops. |
| VII. Sandbox & egress | N/A | No untrusted/third-party code execution is introduced. |
| VIII. Privacy & E2EE | N/A | No new personal-data subgraph or E2EE surface; shares only narrow visibility, never widen it. |

**Result**: PASS. No deviations require Complexity Tracking beyond the sequencing note on 041 (below).

## Project Structure

### Documentation (this feature)

```text
specs/045-views-filters-saved/
├── plan.md              # This file
├── spec.md              # Feature specification (already written)
├── research.md          # Phase 0 output (/speckit-plan)
├── data-model.md        # Phase 1 output (View node, shared_with edge, Filter/Render value objects)
├── quickstart.md        # Phase 1 output (filter a view, save it, share it — end to end)
├── contracts/           # Phase 1 output (POST /v1/query enforcement, /v1/views CRUD, /v1/views/:id/resolve)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
packages/
├── novaql/src/
│   ├── ast.ts                         # EXTEND: RenderClause already exists; export a stable serialize/parse helper for the View node
│   ├── parser.ts                      # USE AS-IS: TYPE_ALIASES already maps the six collection plurals → node types
│   └── planner.ts                     # EXTEND: apply a default LIMIT when query.limit is undefined (FR-011)
├── view-blocks/src/
│   ├── selection.ts                   # USE AS-IS: SelectionModel (immutable; with/without/toggle/clear/prune)
│   ├── filter-model.ts                # NEW: UI-control predicates ⇄ NovaQL string (build + describe), reusing novaql Operator/Predicate
│   ├── filter-model.unit.test.ts      # NEW
│   ├── saved-view.ts                  # NEW: (de)serialize collection + query + RenderClause ⇄ View-node properties
│   ├── saved-view.unit.test.ts        # NEW
│   ├── view-blocks.invariant.test.ts  # EXTEND: layout-independent-filter + selection-prune invariants
│   └── index.ts                       # EXTEND: export filter-model, saved-view, SelectionModel
├── permissions/src/
│   ├── share-scope.ts                 # USE AS-IS: ShareScope.forShare (leak-proof builder)
│   └── policy.ts                      # USE AS-IS: PolicyService.canReadNode / canModifyNode (gate View mutation on ownership)
├── api-client/src/
│   ├── client.ts                      # EXTEND: query(collection, filters?) builder; saved-view CRUD; resolveSharedView(id)
│   ├── types.ts                       # EXTEND: SavedView, ShareGrant, query-with-filters input types
│   └── index.ts                       # EXTEND: re-export new types
└── database/src/
    └── migrations.ts                  # EXTEND: additive migration — view_shares token table + unique index on shared_with edges

apps/sync-server/src/
├── routes.ts                          # EXTEND: per-row canReadNode on POST /v1/query; /v1/views CRUD; /v1/views/:id/resolve (ShareScope.forShare)
├── routes.integration.test.ts        # EXTEND: query enforcement, saved-view CRUD, share resolve
└── authz.invariant.test.ts            # EXTEND: share-leak-proof + cross-workspace share-denied invariants

apps/web/src/
├── components/
│   ├── filter-bar.tsx                 # NEW: predicate chips + collection selector + free-text box (thin shell over filter-model)
│   ├── filter-bar.unit.test.tsx       # NEW
│   ├── view-shell.tsx                 # NEW: shared chrome (FilterBar + collection + error banner + empty state) wrapping each layout
│   ├── saved-views-panel.tsx          # NEW: list / open / rename / delete saved views; Save button
│   ├── saved-views-panel.unit.test.tsx# NEW
│   ├── board-view.tsx                 # EDIT: drop hardcoded 'tasks'; consume collection + filters + selection
│   ├── table-view.tsx                 # EDIT: same
│   ├── timeline-view.tsx              # EDIT: same (+ selection where applicable)
│   ├── calendar-view.tsx              # EDIT: same
│   └── app-shell.tsx                  # EDIT: mount ViewShell/SavedViewsPanel; route saved view → renderer
├── hooks/
│   └── use-nodes.ts                   # EDIT: accept (collection, filters) → NovaQL via filter-model; keep workspace-scoped key + purge
└── store/
    └── selection.ts                   # NEW: Zustand slice holding a SelectionModel (ephemeral, per session)

apps/mobile/src/
└── selectors/                         # consumes the same view-blocks filter-model + SelectionModel; full RN filter UI may land incrementally
```

**Structure Decision**: Web application + mobile + API over the existing shared-package monorepo. The dominant cost lives in `apps/web` (the missing UI) and in two thin shared packages (`view-blocks` filter-model + saved-view serialization), with a small, additive server slice (read enforcement on the existing query route, plus `/v1/views` CRUD and a share-resolve endpoint). No new package is created — every responsibility maps to an existing package, honoring "shared core, thin shells." `apps/mobile` consumes the identical `view-blocks`/`api-client`/`novaql` logic; only its presentation layer lands incrementally (per the spec's mobile assumption).

## Complexity Tracking

> No constitution violations require justification. One **sequencing dependency** is recorded for transparency (not a deviation):

| Item | Why it is acceptable now | Why a stronger alternative is deferred |
|------|--------------------------|----------------------------------------|
| `created_by` ownership for "edit/delete a view you own" and the real principal for `me()` are hardened in epic **041**, which 045 depends on. | The enforcement **point** is server-side and swappable today (the dev-header principal resolves through the same `PolicyService.canModifyNode` / `ctx.me` path). Filters never trust a client-supplied identity even now. | Blocking 045 on 041's full IdP/ownership rollout would stall the cheapest credible-product unlock in Bucket 1; instead 045 wires the correct authority seam and 041 swaps the principal source behind it without touching routes. |
