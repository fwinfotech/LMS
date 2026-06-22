# Implementation Plan: Web Foundation — React 19 + Vite SPA

**Branch**: `023-web-foundation` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/023-web-foundation/spec.md`

## Summary

Stand up `apps/web`: a runnable React 19 + Vite single-page app that wires the already-built
`@novaflow/api-client` (021) and `@novaflow/view-blocks` (022) to the live sync-server and renders them. The
app constructs ONE runtime — a TanStack Query `QueryClient`, a Zustand session store, and a `NovaFlowClient`
— exactly once (`createRuntime`) and passes it down via React context (`RuntimeProvider`/`useRuntime`), so
the query cache and the typed client are shared app-wide and injectable in tests. The session store is the
client's `AuthProvider`; its context-change is wired at construction to `queryClient.clear()`, which is the
feature's named safety invariant (**WORKSPACE-PURGE**: switching workspace or signing out purges the cache so
tenant A's nodes can never render under tenant B — the client mirror of backend tenant isolation).

The shell (`AppShell`) is React Router with nav links for the four views, a workspace switcher, the role
display, and sign-out. Each view (`BoardView`, `TableView`, `TimelineView`, `CalendarView`) reads Task nodes
through one shared hook, `useNodes(collection)`, which runs a workspace-scoped TanStack Query against
`NovaFlowClient.query` (NovaQL over `POST /v1/query`) and feeds the result into the corresponding pure
`@novaflow/view-blocks` builder. Loading/empty/error are explicit surfaces (`Loading`/`Empty`/`ErrorBanner`)
so no view ever blank-screens. Dev sign-in establishes a header-auth principal; WebAuthn/SSO and a real
session token are deferred to 041 (the `AuthProvider.refresh` here is a no-op stand-in).

**Technical approach**: create one new app (`apps/web`), no new package and no backend change. All domain and
client logic is reused from `@novaflow/api-client` and `@novaflow/view-blocks`; the React components are thin
presentation (Principle X). The only infra change outside `apps/web` is widening the root Vitest include glob
from `.test.ts` to `.test.{ts,tsx}` so component tests (jsdom via per-file pragma) run alongside the existing
node-environment package tests.

## Technical Context

**Language/Version**: TypeScript (strict) targeting the browser, per the locked stack (React 19 + Vite +
TanStack Query + Zustand for web).

**Primary Dependencies**: React 19 + `react-dom` 19; `react-router-dom` 7 (routing/nav); `@tanstack/react-query`
5 (`QueryClient`, `QueryClientProvider`, `useQuery`); `zustand` 5 (session store); `@novaflow/api-client`
(`NovaFlowClient`, `AuthProvider`/`AuthState`, `Transport`, `GraphNode`, `isApiError` — reused unchanged);
`@novaflow/view-blocks` (`buildKanban`, `buildTable`, `buildTimeline`, `buildCalendar` and their option/spec
types — reused unchanged). Dev/build: `vite` 7 + `@vitejs/plugin-react` (Fast Refresh + automatic JSX
runtime); `@testing-library/react` + `@testing-library/dom` + `jsdom` for component tests.

**Storage**: None added. The app reads graph nodes from the sync-server over HTTP via `NovaFlowClient.query`
(`POST /v1/query`); client-side, the only "store" is the in-memory TanStack Query cache (purged on context
change) and the Zustand session store. No browser persistence, no migration, no schema change in this epic.

**Testing**: Vitest projects. `unit` — React component tests under jsdom (`app.unit.test.tsx` renders the full
app tree against a fake transport and asserts sign-in vs. shell and resolved task cards; `board-view.unit.test.tsx`
asserts Kanban grouping and the empty state). `invariants` — the named WORKSPACE-PURGE test
(`apps/web/src/store/session.invariant.test.ts`) builds a runtime with a fake transport and asserts that
switching workspace and signing out purge the cache while a same-workspace switch does not. Component tests opt
into jsdom via a per-file `// @vitest-environment jsdom` pragma; pure packages stay in the node environment.

**Target Platform**: Modern-browser web SPA built by Vite (dev server on port 5173; `VITE_API_URL` selects the
sync-server, default `http://localhost:3100`). Mobile (React Native) is out of scope for this epic.

**Project Type**: Web application — a React SPA (`apps/web`) over the shared domain/client packages
(`packages/api-client`, `packages/view-blocks`), talking to the existing Fastify API service (`apps/sync-server`).

**Performance Goals**: No per-epic latency target beyond not regressing the existing gate. Each view runs a
single workspace-scoped query and renders a pure view-model; the production bundle builds via Vite (the build
that ships this foundation compiled ~106 modules).

**Constraints**: One runtime constructed once and shared via context; all node data flows through the shared
`NovaFlowClient.query` (no parallel query path, no hand-rolled fetch); query keys include the workspace id and
the cache is purged on context change (no cross-tenant cache bleed); the role is client-held for affordances
only (server is the sole authority); no view blank-screens (explicit loading / empty / error surfaces);
components are thin presentation over the shared packages.

**Scale/Scope**: One new app, ~20 source files (runtime + context + session store + 5 view/shell components +
2 status/sign-in surfaces + 4 view-block components + small date/theme helpers + test harness), 2 component
test files (4 cases: `app.unit.test.tsx`, `board-view.unit.test.tsx`), 1 named invariant suite (3 cases). No
new package, no backend route, no migration.

## Constitution Check

*GATE: re-checked after the design below. All touched principles PASS. NovaFlow constitution principles are
cited; this epic also realizes the frontend constitution Articles 2 (auth is display-only on the client),
3 (explicit workspace context — the tenant-isolation mirror), and 7 (shared core, thin shells) named in
the commit.*

- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. The session store fires
  `onContextChange` on `switchWorkspace` and `signOut`; `createRuntime` wires that to `queryClient.clear()`,
  so a workspace switch (or sign-out) PURGES the cache and tenant A's cached nodes can never render under
  tenant B (FR-006/FR-007). Every view query is keyed by the active workspace id
  (`['nodes', workspaceId, collection]`) and is `enabled` only when a workspace context exists (FR-010). A
  same-workspace switch is a guarded no-op that does not churn the cache (FR-008). This is the feature's
  **named safety invariant**, proven by `apps/web/src/store/session.invariant.test.ts` (INVARIANT
  WORKSPACE-PURGE) — the client mirror of the backend tenant-isolation invariant.
- **III. Authorization — node/edge RBAC (NON-NEGOTIABLE)** — PASS. The client holds the principal's role for
  display and UI affordances only (the shell shows the role and a sign-out control); it is never treated as
  authority. The `NovaFlowClient` carries the principal to the server via the session-backed `AuthProvider`,
  and the sync-server remains the sole authority on every protected action (FR-005). No client-side
  permission decision is trusted for data access.
- **IX. API & error discipline** — PASS. All node reads go through `NovaFlowClient.query` (NovaQL over
  `POST /v1/query`), which already unwraps `.data` and maps `{ error: { code } }` to a typed `ApiError`; the
  web app adds no parallel query path or hand-rolled fetch (FR-011). Every view renders explicit
  loading/empty states and an `ErrorBanner` (`apps/web/src/components/status.tsx`) that maps a typed
  `ApiError` to `code: message` (and any other error to its message) so the UI never blank-screens on error
  (FR-016/FR-017) — the "never blank-screen on an error" discipline (Principle IX).
- **X. Clean / hexagonal architecture** — PASS. All domain/client logic is reused from the framework-agnostic
  packages (`@novaflow/api-client` for transport/auth/typed client; `@novaflow/view-blocks` for the pure
  Kanban/Table/Timeline/Calendar view-models). The React components are thin presentation: `useNodes` runs a
  query and hands the node list straight to a `build*` function; the view components only render the returned
  view-model (FR-012–FR-015, FR-018). Strict TypeScript; the runtime is constructed via a single factory and
  injected, so the client wiring is testable behind a fake `Transport` (FR-002/FR-019). New client logic is
  not duplicated per platform — it lives in the shared packages (Article 7: shared core, thin shells).

Not touched by this epic (no gate impact): I Graph integrity (the app reads nodes, it neither denormalizes
the graph nor adds a new invariant beyond the client cache-isolation mirror, which is filed under II); IV CRDT
correctness (no collaborative ops — read-only views); V Temporal/append-only (no history/audit mutation); VI
Idempotency (no unsafe writes — the app is read-only at this stage; the offline-queue/idempotency path stays
in api-client and is wired by a later write epic); VII Sandbox & egress (no untrusted code); VIII Privacy &
E2EE (no E2EE-sensitive data path).

## Project Structure

### Documentation (this feature)

```text
specs/023-web-foundation/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file
└── tasks.md             # As-built task list
```

(No research.md / data-model.md / contracts/ needed: no open research question, no schema change, and the
node/query contracts already exist in `@novaflow/api-client` and the sync-server.)

### Source Code (repository root) — real monorepo paths from the 023 diff

```text
apps/web/
├── index.html                                  # NEW: SPA host page (#root + /src/main.tsx module)
├── package.json                                # NEW: @novaflow/web — React 19 + Vite + RQ + Zustand deps
├── tsconfig.json                               # NEW: extends base; DOM libs, react-jsx, vite/client types
├── vite.config.ts                              # NEW: @vitejs/plugin-react, dev port 5173, dist + sourcemap
└── src/
    ├── main.tsx                                # NEW: createRoot(#root).render(<StrictMode><App/></StrictMode>)
    ├── app.tsx                                 # NEW: App root — RuntimeProvider; signed-out → SignIn, in → shell
    ├── app.unit.test.tsx                       # NEW (unit, jsdom): sign-in vs. shell; task card resolves via query
    ├── theme.ts                                # NEW: minimal inline design tokens (no CSS framework)
    ├── test-runtime.ts                         # NEW: nodesTransport / testRuntime / tnode test harness
    ├── lib/
    │   ├── runtime.ts                          # NEW: createRuntime — QueryClient + session store + client;
    │   │                                       #   wires onContextChange → queryClient.clear() (WORKSPACE-PURGE)
    │   ├── runtime-context.tsx                 # NEW: RuntimeProvider/useRuntime/useClient/useSession (+ RQ provider)
    │   └── dates.ts                            # NEW: UTC month helpers for timeline/calendar
    ├── store/
    │   ├── session.ts                          # NEW: Zustand session store + storeAuthProvider (AuthProvider adapter)
    │   └── session.invariant.test.ts           # NEW (invariants): INVARIANT WORKSPACE-PURGE (the NAMED invariant)
    ├── hooks/
    │   └── use-nodes.ts                         # NEW: workspace-scoped useQuery over NovaFlowClient.query
    └── components/
        ├── app-shell.tsx                       # NEW: router + nav + workspace switcher + role/sign-out header
        ├── sign-in.tsx                         # NEW: dev sign-in form (accountId/workspaceId/role → signIn)
        ├── workspace-switcher.tsx              # NEW: switch active workspace (purges cache via store)
        ├── status.tsx                          # NEW: Loading / Empty / ErrorBanner (never blank-screen)
        ├── board-view.tsx                      # NEW: Kanban via buildKanban (status columns)
        ├── board-view.unit.test.tsx            # NEW (unit, jsdom): status grouping + empty state
        ├── table-view.tsx                      # NEW: sortable table via buildTable
        ├── timeline-view.tsx                   # NEW: month timeline via buildTimeline
        └── calendar-view.tsx                   # NEW: month calendar via buildCalendar

vitest.config.ts                                # EDIT: include glob .test.ts → .test.{ts,tsx} (component tests)

packages/api-client/                            # REUSE unchanged: NovaFlowClient, AuthProvider/AuthState,
                                                #   Transport, GraphNode, isApiError, query()
packages/view-blocks/                           # REUSE unchanged: buildKanban/buildTable/buildTimeline/buildCalendar
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo. **One new app
(`apps/web`) is created; no new package and no backend change.** All domain/client logic is reused from
`@novaflow/api-client` and `@novaflow/view-blocks` (Principle X / frontend Article 7: shared core, thin
shells). The single cross-cutting infra edit is the root Vitest include glob (`vitest.config.ts`), widened
from `.test.ts` to `.test.{ts,tsx}` so React component tests run; component tests opt into jsdom per-file and
pure packages stay in the node environment.

## Complexity Tracking

No constitutional deviations. This epic creates one app of thin React presentation over already-built shared
packages, adds no new package, no backend route, no migration, and no new architectural pattern. The runtime
is wired once via a single factory and injected for tests. The lone infra change (the Vitest glob widening)
is the minimum needed to run `.tsx` component tests alongside the existing node-environment suites.
Complexity Tracking is therefore not applicable.
