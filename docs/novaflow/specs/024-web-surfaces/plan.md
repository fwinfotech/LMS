# Implementation Plan: Web Surfaces — Node CRUD, NovaQL Console, Time-Travel, Conflict Cards

**Branch**: `024-web-surfaces` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/024-web-surfaces/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20). Every item below describes code that exists
on `main` as of commit `22274a6`.

## Summary

Turn the read-only SPA shipped by 023-web-foundation into an interactive app by adding four surfaces
over endpoints the api-client already exposes, and harden the whole app to the frontend NEVER-500 rule.
All four slices are thin React presentation — no new server route, no new client method, no migration:

1. **Node CRUD (P1)** — a `NodeInspector` Inspect screen: create a node of a chosen type with an
   optional title, then load any node by id and edit its `properties` (pretty-printed JSON), save,
   delete, and view its impact counts. Backed by a new `hooks/use-node.ts` wrapping the existing
   `client.createNode` / `getNode` / `updateNode` / `deleteNode` / `impact` via TanStack Query. Invalid
   properties JSON is flagged inline (no request sent); a missing node renders a banner — no crash.
2. **NovaQL console (P1)** — a `QueryConsole` that runs `client.query(text)` and renders node results
   or aggregate rows. A `PARSE_ERROR` (which carries a `position`) renders inline with line/column via
   a local `QueryError` — the UI realization of the server's never-500-for-bad-input guarantee.
3. **Time-travel (P2)** — a `TimeTravel` surface that loads `client.history(docId)` (version /
   lamport / client / created log) and restores a version via `client.restore(docId, version,
   'web-restore')` (a non-destructive append), invalidating the history query on success. Rendering
   historical *content* needs the CRDT editor and is deferred.
4. **Conflict cards (P3)** — a presentational `ConflictCard` mirroring `@novaflow/conflicts` (kept as
   a LOCAL type so the browser bundle doesn't pull the pg-backed conflicts package) with a resolve
   action, tested in isolation; plus a `ConflictInbox` route that shows an HONEST deferred/empty state
   because the live inbox needs a backend conflict-inbox endpoint that isn't wired yet.

**Cross-cutting NEVER-500-UI**: a new `ErrorBoundary` wraps all routes in `app-shell.tsx` (catches
render-time throws → banner fallback), pairing with the existing `ErrorBanner` (which renders ANY
thrown value safely). Together they are the named safety invariant. The app shell also gains four nav
entries (Inspect / Query / History / Conflicts). Test infra: `vitest.config.ts` sets `globals: true`
so `@testing-library/react` auto-cleanup runs between renders; a shared `test-runtime.ts` provides fake
transports and a signed-in runtime for the component/invariant tests.

## Technical Context

**Language/Version**: TypeScript (strict) targeting the browser, per the locked stack.

**Primary Dependencies**: React 19 + Vite + `react-router` (the `app-shell.tsx` `Routes`/`Route`/
`Navigate`); `@tanstack/react-query` (`useQuery`/`useMutation`/`useQueryClient` in `use-node.ts` and
`time-travel.tsx`); Zustand session store via `useSession`; `@novaflow/api-client`
(`NovaFlowClient.createNode`/`getNode`/`updateNode`/`deleteNode`/`impact`/`query`/`history`/`restore`,
the `ApiError`/`isApiError`/`networkError` error model with `ApiError.position`, and the
`GraphNode`/`ImpactResult`/`QueryResult`/`CreateNodeInput`/`Properties`/`HistoryEntry`/`Transport`
types — all REUSED unchanged); `@testing-library/react` + Vitest (jsdom env per-file pragma) for tests.

**Storage**: None added. These surfaces read/write through the existing api-client over the existing
`/v1` endpoints; PostgreSQL is untouched by this feature — no migration, no schema change.

**Testing**: Vitest projects — `unit` (the three component suites: `node-inspector.unit.test.tsx`,
`query-console.unit.test.tsx`, `conflict-card.unit.test.tsx` — 9 component tests; each jsdom via a
`// @vitest-environment jsdom` pragma) and `invariants` (the named NEVER-500-UI suite,
`error-boundary.invariant.test.tsx` — 7 assertions). `globals: true` was added to the Vitest base
config to enable `@testing-library/react`'s automatic between-test cleanup. The existing shared
`test-runtime.ts` (from 023) is EXTENDED here with the helpers these suites need — the
`routeTransport(handler)` fake `Transport`, the signed-in `runtimeWith(transport)` runtime, and the
`data`/`apiErr` response builders (`HttpResponseLike`); its pre-existing `nodesTransport`/`testRuntime`/
`tnode` helpers are reused unchanged.

**Target Platform**: Modern-browser web SPA (Vite). Mobile (React Native) is out of scope for this
feature (spec Assumptions).

**Project Type**: Web application — React SPA (`apps/web`) over the shared `@novaflow/api-client`
package. This feature touches only `apps/web` plus the repo-root `vitest.config.ts`.

**Performance Goals**: No per-feature perf target beyond not freezing the UI. Queries are keyed and
deduped by TanStack Query; renders are simple presentational lists/tables.

**Constraints**: Every error path renders a banner, boundary fallback, or explicit empty state — no
surface blank-screens (NEVER-500-UI). A `PARSE_ERROR` renders inline with line/column rather than
throwing. Restore is non-destructive (it appends; history stays intact). The Conflict Card type stays
LOCAL so the browser bundle does not pull the pg-backed `@novaflow/conflicts` package. New node/impact
reads are keyed by workspace id to respect workspace isolation in the cache.

**Scale/Scope**: Frontend-only. 6 new `apps/web` source files (5 components — `node-inspector.tsx`,
`query-console.tsx`, `time-travel.tsx`, `conflict-card.tsx`, `error-boundary.tsx` — plus 1 hook,
`hooks/use-node.ts`), 4 new test files (3 unit + 1 invariant), edits to `app-shell.tsx` (routes + nav +
boundary) and the existing `test-runtime.ts` (adds `routeTransport`/`runtimeWith`/`data`/`apiErr`), and a
3-line `vitest.config.ts` change. No new package, no new server route, no new client method, no migration.

## Constitution Check

*GATE: re-checked against the as-built code. All touched principles PASS.*

- **IX. API & error discipline (the frontend NEVER-500 rule)** — PASS. This is the feature's headline
  principle. The console renders a `PARSE_ERROR`'s `position` (`line`/`column`) inline rather than
  throwing (`query-console.tsx` `QueryError`), realizing "precise parser errors (line/col) — never a
  500 for bad input … the UI never blank-screens on an error: it renders a banner or boundary." The
  shared `ErrorBanner` (`status.tsx`) maps any thrown value — `ApiError` → `code: message`, raw `Error`
  → message, else `'Unknown error'` — to a `role="alert"`, and `ErrorBoundary` (`error-boundary.tsx`)
  catches render-time throws via `getDerivedStateFromError` and renders the banner fallback instead of
  a white screen. The named safety-invariant test is
  **`apps/web/src/components/error-boundary.invariant.test.tsx`** ("INVARIANT NEVER-500-UI"): it
  asserts `ErrorBanner` renders a parse error, a not-found, a network error, a raw `Error`, and a bare
  string without throwing, and that `ErrorBoundary` catches a render throw and shows the fallback (not
  a blank screen) while still rendering healthy children normally.
- **V. Temporal & append-only (NON-NEGOTIABLE)** — PASS. The time-travel surface restores via
  `client.restore(docId, version, 'web-restore')`, which the existing backend implements as a NEW
  appended op — never a destructive overwrite — and the UI invalidates/refetches the history query so
  the intact, append-only history is re-read (`time-travel.tsx`). The UI does not mutate or delete
  history; it only reads `client.history` and triggers the append-only restore. (The backend's own
  temporal invariant from 011-temporal guards the server side; this surface is its UI.)
- **IV. CRDT correctness** — PASS (presentation-only touch). The `ConflictCard` mirrors
  `@novaflow/conflicts`' card shape — a single field-level conflict with an owner and competing
  candidates and a resolve action — consistent with "unresolvable scalar intents produce exactly one
  Conflict Card with an owner." It is kept as a LOCAL presentational type and the route shows an honest
  deferred state rather than inventing ops or a fake feed; clients never invent ops by hand here.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. New node/impact reads in
  `use-node.ts` are keyed `['node', ws, id]` / `['impact', ws, id]` (with `ws` from
  `useSession(s => s.auth?.workspaceId)`), and the history query is keyed `['history', ws, loaded]`,
  matching the existing client cache-keying so a workspace switch does not surface another workspace's
  cached data. Reads are `enabled` only when `ws !== null`. The server remains the authority for the
  actual isolation; the client mirrors it in its cache keys.
- **X. Clean / hexagonal architecture** — PASS. All four surfaces are thin React presentation over the
  shared `@novaflow/api-client`; no client logic is duplicated and no new transport/persistence is
  introduced. The data hooks (`use-node.ts`) wrap the existing client; components consume them. Strict
  TypeScript throughout; the Conflict Card boundary type is declared locally to keep the pg-backed
  conflicts package out of the browser bundle (domain has no infrastructure dependency leaking into the
  shell).

Not touched by this feature (no gate impact): I Graph integrity (no graph-model change — reads/writes
existing nodes via existing endpoints), III Authorization (no new authz surface; server stays the
authority), VI Idempotency (no new unsafe write path — node create/update/delete use the existing
client paths), VII Sandbox & egress (no untrusted code), VIII Privacy & E2EE (no E2EE-sensitive data
path added).

## Project Structure

### Documentation (this feature)

```text
specs/024-web-surfaces/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ — no open research question, no schema change; every
contract these surfaces consume already exists in `@novaflow/api-client` and is listed in the spec's
Key Entities.)

### Source Code (repository root) — real monorepo paths from the git diff

```text
apps/web/src/
├── components/
│   ├── app-shell.tsx                          # EDIT: import + route the 4 new surfaces; wrap all
│   │                                          #   Routes in <ErrorBoundary>; add Inspect/Query/
│   │                                          #   History/Conflicts nav entries
│   ├── node-inspector.tsx                     # NEW: NodeInspector (create) + NodePanel (load/edit/
│   │                                          #   delete/impact); inline invalid-JSON guard; banner
│   ├── node-inspector.unit.test.tsx           # NEW: load+impact, missing-node banner, invalid-JSON
│   ├── query-console.tsx                      # NEW: QueryConsole + QueryError (line/col inline) +
│   │                                          #   QueryResultView (nodes | aggregate)
│   ├── query-console.unit.test.tsx            # NEW: node results, PARSE_ERROR inline, aggregate rows
│   ├── time-travel.tsx                        # NEW: TimeTravel — history table + non-destructive
│   │                                          #   restore (invalidates history on success)
│   ├── conflict-card.tsx                      # NEW: ConflictCard (presentational, local types,
│   │                                          #   resolve action) + ConflictInbox (honest empty)
│   ├── conflict-card.unit.test.tsx            # NEW: renders values, onResolve choice, resolved card
│   ├── error-boundary.tsx                     # NEW: ErrorBoundary (getDerivedStateFromError →
│   │                                          #   ErrorBanner fallback) — UI half of NEVER-500-UI
│   ├── error-boundary.invariant.test.tsx      # NEW: NAMED INVARIANT "NEVER-500-UI" (7 assertions)
│   └── status.tsx                             # REUSE: ErrorBanner / Loading / Empty (ErrorBanner
│                                              #   already renders any thrown value safely)
├── hooks/
│   └── use-node.ts                            # NEW: useNode/useImpact/useCreateNode/useUpdateNode/
│                                              #   useDeleteNode (TanStack Query over the client,
│                                              #   workspace-keyed)
├── lib/
│   ├── runtime-context.tsx                    # REUSE: useClient / useSession / RuntimeProvider
│   └── runtime.ts                             # REUSE: createRuntime / Runtime (used by test-runtime)
├── theme.ts                                   # REUSE: theme / button / input / card styles
└── test-runtime.ts                            # EDIT: extend the 023 harness with routeTransport,
                                               #   runtimeWith, and data/apiErr (HttpResponseLike);
                                               #   nodesTransport/testRuntime/tnode pre-exist (reused)

vitest.config.ts                              # EDIT: add globals:true to the base project config so
                                              #   @testing-library/react auto-cleanup runs between tests
```

**Structure Decision**: Frontend-only change confined to `apps/web` plus the repo-root Vitest config.
**No new package, no new server route, no new client method, no migration.** All four surfaces are thin
React presentation over the existing `@novaflow/api-client`; the only shared-logic addition is the
`use-node.ts` hook file (TanStack Query wrappers over existing client methods). The Conflict Card data
shape is declared LOCALLY in `conflict-card.tsx` rather than imported from `@novaflow/conflicts`, so the
pg-backed conflicts package stays out of the browser bundle — consistent with Principle X (shared core,
thin shells; no infrastructure dependency leaks into presentation).

## Complexity Tracking

No constitutional deviations. This feature strictly consumes existing endpoints through the existing
typed client and adds presentation plus one hook file; it introduces no new package, no migration, no
new write path, and no new architectural pattern.

Two scopes are deliberately and honestly deferred rather than faked, and are NOT complexity deviations:

- **Historical document content rendering** is deferred pending the CRDT editor; the time-travel
  surface ships the version log + restore action against the real endpoints in the meantime.
- **The live conflict inbox** is deferred pending a backend conflict-inbox endpoint; the Conflicts
  route shows an honest empty/deferred state and the Conflict Card is built + tested in isolation,
  rather than wiring a fabricated feed.

Both deferrals are stated in the UI (an explicit empty state) and tracked in the build report — the
NEVER-blank-screen rule applied to not-yet-wired features.
