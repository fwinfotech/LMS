# Feature Specification: Web Foundation — React 19 + Vite SPA

**Feature Branch**: `023-web-foundation`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Stand up the NovaFlow web client foundation: a React 19 + Vite SPA wired to
`@novaflow/api-client` and `@novaflow/view-blocks` over the sync-server API. One runtime (QueryClient +
session store + NovaFlowClient) constructed once and passed via context; sign-in / sign-out / role-aware
shell; the four pure view-blocks (Board, Table, Timeline, Calendar) rendered from a workspace-scoped
TanStack Query; loading/empty/error surfaces that never blank-screen. Frontend constitution Articles 2, 3,
7."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow's domain logic already lives in framework-agnostic packages: the typed transport, auth/refresh
  bridge and offline queue in @novaflow/api-client (021), and the pure Kanban/Table/Timeline/Calendar
  view-models in @novaflow/view-blocks (022). What was missing was a runnable browser app that wires those
  two packages to the live sync-server and renders them. 023 is that shell: one runtime constructed once,
  a session/auth bridge, a router, and four thin view components — the thinnest possible React presentation
  layer over the shared core (Principle X), plus the client mirror of backend tenant isolation
  (WORKSPACE-PURGE).
-->

### User Story 1 - See workspace tasks in four views (Priority: P1)

A signed-in workspace member opens the web app and sees their tasks rendered as a Kanban board, a sortable
table, a month timeline, and a month calendar — each fetched live from the sync-server through the typed
client, with no hand-rolled fetch logic. Today the domain packages exist but there is no app: the
view-models and the client cannot be exercised in a browser at all.

**Why this priority**: This is the foundation every later frontend epic builds on — there is no web product
without a runnable shell that fetches real data and renders the view-blocks. It is the smallest change that
turns "we have a typed client and pure view-models" into "we have a working app". Every subsequent web
feature (link UI, inspector, search, admin surfaces) mounts inside this shell.

**Independent Test**: Inject a runtime backed by a fake transport that answers `POST /v1/query` with a
known task list, render the app signed in, and confirm the app shell (nav) and the task cards resolved
through the query both appear; switch routes to Table/Timeline/Calendar and confirm each renders the same
data through its view-block. Delivers value on its own: the app is usable against a local sync-server.

**Acceptance Scenarios**:

1. **Given** a signed-in member and a workspace with several Task nodes, **When** the app loads on `/board`,
   **Then** the tasks render as Kanban cards grouped into the declared status columns (`open`,
   `in_progress`, `blocked`, `done`), each column showing its card count.
2. **Given** the same signed-in member, **When** they navigate to `/table`, **Then** the tasks render as
   rows in a sortable table (Title / Status / Priority / Estimate), and clicking a column header toggles the
   sort direction.
3. **Given** the same member on `/timeline` or `/calendar`, **When** the view loads, **Then** the tasks are
   placed across the current month by their start/due (timeline bars) or due date (calendar cells), with an
   explicit count of unscheduled / undated tasks.
4. **Given** a workspace with no Task nodes, **When** any view loads, **Then** an explicit empty state is
   shown (e.g. "No tasks yet…"), never a blank screen.
5. **Given** the query is still in flight, **When** a view first mounts, **Then** a loading indicator is
   shown until data resolves.

---

### User Story 2 - Sign in, switch workspace, sign out (Priority: P1)

A user arrives at the app signed out and is shown a sign-in form. They enter an account id, workspace id,
and role; the app establishes a principal and reveals the workspace shell. From the header they can switch
the active workspace or sign out. Switching workspace or signing out clears any cached data so the previous
tenant's nodes never bleed into the new context.

**Why this priority**: Without an authenticated principal the client cannot attach the auth headers the
sync-server requires, and without workspace context the views cannot scope their queries. This story is the
gate to Story 1 and the carrier of the feature's named safety invariant (WORKSPACE-PURGE).

**Independent Test**: Render the app with a signed-out runtime and confirm the sign-in screen shows; sign
in and confirm the shell appears; seed cached query data for workspace A, switch to workspace B (or sign
out), and confirm the workspace-A cache entry is gone — the cross-tenant cache-leak invariant.

**Acceptance Scenarios**:

1. **Given** a user who is not signed in, **When** the app loads, **Then** the sign-in form is shown (not
   the app shell), and the app shell / nav is not rendered.
2. **Given** the sign-in form, **When** the user supplies an account id and workspace id and submits,
   **Then** a principal is established and the app shell with the four-view nav is revealed.
3. **Given** a signed-in member whose query cache holds workspace A's nodes, **When** they switch the active
   workspace to B, **Then** the cache is purged so none of workspace A's nodes can render under B, and the
   active workspace id updates to B (WORKSPACE-PURGE).
4. **Given** a signed-in member, **When** they sign out, **Then** the principal is cleared, the cache is
   purged, and the app returns to the sign-in screen.
5. **Given** a signed-in member, **When** they "switch" to the workspace they are already in, **Then** the
   switch is a no-op and the cache is NOT churned (a same-workspace switch must not throw away valid data).

---

### Edge Cases

- **Render before signed in**: the root renders the sign-in screen, not the shell; no view query runs until
  a workspace context exists (each view query is `enabled` only when `workspaceId !== null`).
- **A view query fails**: the view renders an `ErrorBanner` carrying the typed `ApiError` code+message (or
  any thrown error's message), never a blank screen or a thrown render.
- **Empty result for a view**: each view shows its own explicit empty state rather than an empty grid.
- **Unknown route**: any unmatched path redirects to the default view (`/board`); the bare `/` redirects to
  `/board`.
- **Same-workspace switch / redundant sign-out**: switching to the current workspace, or signing out when
  already signed out, is a guarded no-op (no cache churn, no spurious context-change fire).
- **No browser navigator / offline flag**: runtime construction does not depend on browser-only globals at
  import time; the runtime is built once and injected (tests pass a fake transport), so it constructs the
  same way in jsdom and the browser.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a runnable React 19 + Vite single-page app (`apps/web`) that mounts a
  root React tree into `#root` and builds for production via Vite.
- **FR-002**: The app MUST construct a single runtime — a TanStack Query `QueryClient`, a session store, and
  a `NovaFlowClient` (from `@novaflow/api-client`) — exactly once and pass it down through React context
  (`RuntimeProvider` / `useRuntime`), so the client and query cache are shared app-wide and injectable in
  tests.
- **FR-003**: The `NovaFlowClient` MUST be bound to the session store as its `AuthProvider`, so requests
  carry the active principal's auth and a `baseUrl` resolved from `VITE_API_URL` (defaulting to the local
  sync-server at `http://localhost:3100`).
- **FR-004**: The app MUST gate the UI on sign-in state: when no principal is present it renders the sign-in
  screen; once a principal exists it renders the routed app shell.
- **FR-005**: The sign-in flow MUST let a user establish a principal (account id, workspace id, role) and
  reveal the workspace shell; the role is display-only on the client and gates UI affordances only — the
  server is the sole authority.
- **FR-006**: Switching the active workspace MUST update the session's workspace id and fire a context-change
  that PURGES the query cache, so a previous tenant's cached nodes can never render under the new workspace
  (WORKSPACE-PURGE).
- **FR-007**: Signing out MUST clear the principal and PURGE the query cache, returning the app to the
  sign-in screen.
- **FR-008**: A same-workspace switch (target equals the current workspace) MUST be a no-op that does NOT
  purge or churn the cache; a sign-out while already signed out MUST be a no-op.
- **FR-009**: The app shell MUST provide client-side routing (React Router) with nav links for the four
  views, a workspace switcher, the active role display, and a sign-out control; the bare path and any
  unknown path MUST redirect to the default view.
- **FR-010**: The app MUST fetch nodes for a collection via a workspace-scoped TanStack Query whose query
  key includes the active workspace id, so each tenant's data caches separately and a workspace switch
  (which purges the cache) can never bleed a stale list across tenants; the query MUST be disabled until a
  workspace context exists.
- **FR-011**: Node fetching MUST go through the shared `NovaFlowClient.query` (NovaQL over `POST /v1/query`);
  the web app MUST NOT introduce a parallel query path or hand-rolled `fetch`.
- **FR-012**: The Board view MUST render Task nodes as a Kanban grouped by status using
  `@novaflow/view-blocks` `buildKanban`, over the declared status columns.
- **FR-013**: The Table view MUST render Task nodes as a sortable table using `buildTable`, with
  header-click toggling ascending/descending sort.
- **FR-014**: The Timeline view MUST render Task nodes as horizontal bars across the current month using
  `buildTimeline` (by start/due), and surface a count of unscheduled tasks.
- **FR-015**: The Calendar view MUST bucket Task nodes into a month grid by due date using `buildCalendar`,
  and surface a count of undated tasks.
- **FR-016**: Every view MUST render an explicit loading state while its query is in flight and an explicit
  empty state when there is no data — never a blank screen.
- **FR-017**: Any thrown error in a view MUST render through `ErrorBanner`, which maps a typed `ApiError` to
  its `code: message` and any other error to its message; the UI MUST NOT blank-screen on error.
- **FR-018**: All client logic MUST be reused from the shared packages: the transport/auth/typed client
  from `@novaflow/api-client` and the pure view-models from `@novaflow/view-blocks`; React components stay
  thin presentation over them (no domain logic in the components).
- **FR-019**: The test runtime MUST be injectable: `App` accepts a `runtime` prop so tests render the real
  tree against a fake `Transport`; component tests run under jsdom via a per-file `@vitest-environment`
  pragma while pure packages remain in the node environment.

### Key Entities *(include if feature involves data)*

- **Runtime**: the app's wiring object — `{ queryClient, sessionStore, client }`. Constructed once by
  `createRuntime` and passed via `RuntimeProvider`; tests build a runtime with a fake transport. The
  session store's context-change is wired to `queryClient.clear()` at construction (WORKSPACE-PURGE).
- **Session / AuthState**: the active principal — `accountId`, `workspaceId`, `role`, optional `token`
  (from `@novaflow/api-client`). Held in a Zustand store with `signIn` / `signOut` / `switchWorkspace`
  actions; the store is adapted to the client's `AuthProvider`. The role is display-only (UI affordances);
  the server enforces.
- **GraphNode**: a graph node read from the sync-server (id, `workspaceId`, `type`, `properties`, timestamps,
  soft-delete marker). The four views render Task-typed nodes; titles come from `properties.title`.
- **View-model (Kanban / Table / Timeline / Calendar view)**: the pure derived shape produced by the
  `@novaflow/view-blocks` builders from a node list — columns/cards, columns/rows+cells, bars/unscheduled,
  days/undated respectively. Rendered, not computed, by the web components.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A signed-in member can load their workspace tasks and see them rendered across all four views
  (Board, Table, Timeline, Calendar) without leaving the app, where today the success rate is 0% (no web app
  exists).
- **SC-002**: 100% of the app's node data flows through the shared `NovaFlowClient.query` path; the web app
  adds 0 parallel query engines and 0 hand-rolled fetch call sites.
- **SC-003**: After a workspace switch or sign-out, 0% of the previous workspace's cached nodes remain in
  the query cache (proven by the named WORKSPACE-PURGE invariant test).
- **SC-004**: A same-workspace switch churns 0% of the cache (valid data is retained), distinguishing a real
  context change from a no-op.
- **SC-005**: No view surface in this feature blank-screens: 100% of loading, empty, and error paths render
  an explicit indicator, empty state, or error banner.
- **SC-006**: The production app builds via Vite and the component + invariant tests pass under the extended
  Vitest glob (`.test.{ts,tsx}`), keeping the full repo gate green.

## Assumptions

- Authentication at this stage is the dev header stand-in: the sign-in form sets an `accountId` /
  `workspaceId` / `role` principal; WebAuthn/SSO and a real server session token are deferred to a later
  epic (041). The role is client-held for affordances only; the server is the sole authority.
- The four views read Task-typed nodes via the NovaQL collection `tasks` over the existing `POST /v1/query`
  route; no new server route, no new persistence, and no schema change are introduced by this epic.
- The view-models are reused unchanged from `@novaflow/view-blocks` (022); this epic adds the React
  presentation only and introduces no new view-model logic.
- The typed client, transport, auth/refresh bridge, and offline queue are reused from `@novaflow/api-client`
  (021); at this stage the session's `AuthProvider.refresh` is a no-op stand-in (dev header auth has nothing
  to refresh) — real refresh wiring lands with the server session token in 041.
- Status columns for the board (`open`, `in_progress`, `blocked`, `done`) and table columns (Title / Status
  / Priority / Estimate) are the foundation defaults; richer per-view configuration (filters, saved views,
  arbitrary collections) is out of scope for this epic and lands in later view epics (045).
- Styling is minimal inline design tokens (`theme.ts`) — no CSS framework dependency for the foundation; a
  token stylesheet / theming system is out of scope here.
- Mobile (React Native) is out of scope; web is the target surface for this epic.
- Safety invariant guarding this feature: **switching workspace (or signing out) purges the query cache** —
  tenant A's cached nodes can never render under tenant B (the client mirror of backend tenant isolation),
  proven by a named invariant test (frontend constitution Article 3; NovaFlow constitution Principle II).
