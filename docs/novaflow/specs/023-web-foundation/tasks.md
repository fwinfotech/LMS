# Tasks: Web Foundation — React 19 + Vite SPA

**Feature Branch**: `023-web-foundation`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task complete; the feature is built and merged to main.

**Input**: Design documents from `/specs/023-web-foundation/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus component
coverage (Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**switching workspace (or signing out) purges the query cache** (WORKSPACE-PURGE), proven by
`apps/web/src/store/session.invariant.test.ts` (NovaFlow constitution Principle II; frontend Article 3).

**Organization**: Tasks are grouped by user story so each story is independently implementable and testable.
US1 (see workspace tasks in four views) is the visible MVP; it depends on the runtime + session foundation,
and US2 (sign in / switch workspace / sign out) carries the WORKSPACE-PURGE invariant that scopes US1's
queries.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (App Scaffolding)

**Purpose**: Stand up the `apps/web` Vite app so React/TanStack Query/Zustand and the workspace packages
resolve, before any runtime or view code is written. No new package; the app depends on the existing
`@novaflow/api-client` and `@novaflow/view-blocks` via `workspace:*`.

- [x] T001 Create `apps/web/package.json` (`@novaflow/web`, private, ESM) with dependencies
  `@novaflow/api-client` + `@novaflow/view-blocks` (`workspace:*`), `react`/`react-dom` 19,
  `react-router-dom` 7, `@tanstack/react-query` 5, `zustand` 5, and dev deps `vite` 7 + `@vitejs/plugin-react`,
  `@testing-library/react`/`@testing-library/dom`, `jsdom`, React types; scripts `dev`/`typecheck`/`lint`/
  `build`/`preview`.
- [x] T002 [P] Create `apps/web/vite.config.ts` (the `@vitejs/plugin-react` plugin for Fast Refresh + automatic
  JSX runtime, dev server port 5173, `build.outDir: dist` + sourcemaps) and `apps/web/tsconfig.json` (extends
  `tsconfig.base.json`; `lib` DOM + DOM.Iterable, `jsx: react-jsx`, types node/react/react-dom/`vite/client`).
- [x] T003 [P] Create `apps/web/index.html` (the SPA host page: `#root` div + `<script type="module"
  src="/src/main.tsx">`) and `apps/web/src/main.tsx` (mount `<App/>` into `#root` via `createRoot` inside
  `<StrictMode>`). (FR-001.)
- [x] T004 [P] Create `apps/web/src/theme.ts`: minimal inline design-token object (`theme`, `STATUS_COLOR`,
  `card`/`button`/`input` style presets) — no CSS-framework dependency for the foundation.

---

## Phase 2: Foundational (Runtime + Session — Blocking Prerequisites)

**Purpose**: Build the single shared runtime (QueryClient + session store + NovaFlowClient) and the
session/auth bridge that BOTH user stories depend on, and wire the WORKSPACE-PURGE behavior at construction.
No view or shell work begins until the runtime and the context provider exist.

**⚠️ CRITICAL**: Every component reads the runtime via context, and every view query is workspace-scoped, so
`createRuntime` + the session store + `RuntimeProvider`/`useSession` are shared foundation. The session
store's `onContextChange` MUST be wired to `queryClient.clear()` here — this is the named safety invariant.

- [x] T005 [US2] Create `apps/web/src/store/session.ts`: a Zustand session store (`auth: AuthState | null`
  with `signIn`/`signOut`/`switchWorkspace`) where `switchWorkspace` (to a DIFFERENT workspace) and `signOut`
  fire `deps.onContextChange()`, and a same-workspace switch / already-signed-out sign-out are guarded no-ops
  (FR-005, FR-006, FR-007, FR-008). Add `storeAuthProvider` adapting the store to api-client's `AuthProvider`
  (`current()` returns the auth; `refresh()` is a no-op stand-in for dev header auth). (Principle III.)
- [x] T006 [US2] Create `apps/web/src/lib/runtime.ts`: `createRuntime(config)` building a TanStack
  `QueryClient` (retry off, no refetch-on-focus), a session store wired with
  `onContextChange: () => queryClient.clear()` (**WORKSPACE-PURGE**), and a `NovaFlowClient` bound to the
  store via `storeAuthProvider` with `baseUrl` from `VITE_API_URL` (default `http://localhost:3100`) and an
  optional injectable `transport`. Export the `Runtime` type. (FR-002, FR-003, FR-006; Principles II & X.)
- [x] T007 [US2] Create `apps/web/src/lib/runtime-context.tsx`: `RuntimeProvider` (provides the runtime via
  React context AND wraps children in `QueryClientProvider`), `useRuntime`/`useClient`, and `useSession`
  (subscribe to a slice of session state). Throws if used outside a provider. (FR-002.)
- [x] T008 [P] Create `apps/web/src/test-runtime.ts`: the component-test harness — `nodesTransport(nodes)` (a
  fake `Transport` answering `POST /v1/query` with a fixed node list, 404 otherwise), `testRuntime(nodes,
  signedIn)` (a runtime on the fake transport, optionally pre-signed-in), and `tnode(id, props, type)`. Enables
  injecting the runtime for tests (FR-019).

**Checkpoint**: The runtime, session store, and context provider exist and typecheck; the cache-purge wiring
is in place. User-story UI can begin.

---

## Phase 3: User Story 2 - Sign in, switch workspace, sign out (Priority: P1)

**Goal**: Gate the app on sign-in state, let a user establish a header-auth principal and reveal the shell,
and let them switch the active workspace or sign out — with the workspace switch / sign-out purging the cache
so the previous tenant's nodes never bleed into the new context. This story carries the WORKSPACE-PURGE
invariant.

**Independent Test**: Render the app with a signed-out runtime → sign-in screen shows; sign in → shell shows;
seed cached query data for workspace A, switch to B (or sign out) → the workspace-A cache entry is gone; a
same-workspace switch keeps the cache.

### Tests for User Story 2

- [x] T009 [US2] **NAMED SAFETY INVARIANT** — "switching workspace (or signing out) purges the query cache":
  create `apps/web/src/store/session.invariant.test.ts` (INVARIANT WORKSPACE-PURGE) that builds a runtime on
  the fake transport, signs in to workspace A, seeds `queryClient` cache for A, then asserts: (a) switching to
  B purges A's cache and updates the active workspace to B; (b) signing out purges the cache and clears auth;
  (c) switching to the SAME workspace does NOT churn the cache. (FR-006, FR-007, FR-008, SC-003, SC-004;
  Principle II.)

### Implementation for User Story 2

- [x] T010 [US2] Create `apps/web/src/components/sign-in.tsx`: a dev sign-in form (account id / workspace id /
  role select) that calls `signIn({ accountId, workspaceId, role })` on submit, pre-filled with the seeded demo
  workspace so the app is usable against a local sync-server. The role is display-only (server is the sole
  authority). (FR-004, FR-005.)
- [x] T011 [US2] Create `apps/web/src/components/workspace-switcher.tsx`: a header control showing the active
  workspace id and an input + button that calls `switchWorkspace(next)` (disabled when empty), so switching
  purges the cache via the store. (FR-006.)
- [x] T012 [US2] Create `apps/web/src/app.tsx`: the `App` root — wrap the tree in `RuntimeProvider` (default
  runtime built once and cached; tests inject one via the `runtime` prop), and a `Root` that renders `SignIn`
  when signed out and the routed `AppShell` (inside `BrowserRouter`) when a principal exists. (FR-004, FR-019.)

**Checkpoint**: The app gates on sign-in, reveals the shell on a principal, and purges the cache on workspace
switch / sign-out — the WORKSPACE-PURGE invariant is green. The shell is ready to host the views.

---

## Phase 4: User Story 1 - See workspace tasks in four views (Priority: P1) 🎯 MVP

**Goal**: Render workspace Task nodes as a Kanban board, a sortable table, a month timeline, and a month
calendar — each fetched live through one shared workspace-scoped query over `NovaFlowClient.query` and fed
into the matching pure `@novaflow/view-blocks` builder, with explicit loading/empty/error surfaces.

**Independent Test**: Inject a runtime with a fake transport returning a known task list, render the app
signed in, confirm the shell nav and the resolved task cards appear; navigate Board → Table → Timeline →
Calendar and confirm each renders the data through its view-block; an empty result shows the empty state.

**Reuses**: `@novaflow/api-client` (`NovaFlowClient.query`, `GraphNode`, `isApiError`) and
`@novaflow/view-blocks` (`buildKanban`/`buildTable`/`buildTimeline`/`buildCalendar`) UNCHANGED.

### Tests for User Story 1

- [x] T013 [P] [US1] Create `apps/web/src/app.unit.test.tsx` (`// @vitest-environment jsdom`): renders the
  full `App` tree against a fake transport — signed out shows the sign-in screen ("Enter workspace"); signed in
  shows the shell nav ("Board") AND a task card resolved through the query. (US1-1, US2-1, US2-2; FR-004,
  FR-010, FR-016.)
- [x] T014 [P] [US1] Create `apps/web/src/components/board-view.unit.test.tsx` (`// @vitest-environment
  jsdom`): renders `BoardView` inside a `RuntimeProvider` and asserts task cards group into the declared status
  columns, the declared columns render as headers, and an empty result shows the "No tasks yet" empty state.
  (US1-1, US1-4; FR-012, FR-016.)

### Implementation for User Story 1

- [x] T015 [US1] Create `apps/web/src/lib/dates.ts`: small UTC date helpers (`currentMonth`, `daysInMonth`,
  `monthRange`) for the timeline/calendar month windows. (FR-014, FR-015.)
- [x] T016 [US1] Create `apps/web/src/components/status.tsx`: the no-blank-screen surfaces — `Loading`,
  `Empty(label)`, and `ErrorBanner(error)` which maps a typed `ApiError` to `code: message` (via `isApiError`)
  and any other error to its message, rendered with `role="alert"`. (FR-016, FR-017; Principle IX.)
- [x] T017 [US1] Create `apps/web/src/hooks/use-nodes.ts`: `useNodes(collection)` — a TanStack `useQuery` keyed
  `['nodes', workspaceId, collection]`, `enabled` only when a workspace context exists, whose `queryFn` calls
  `client.query(collection)` and returns the node list (NovaQL over `POST /v1/query`). Workspace-scoped keying
  means a switch (which purges the cache) can never bleed a stale list across tenants. (FR-010, FR-011;
  Principle II.)
- [x] T018 [P] [US1] Create `apps/web/src/components/board-view.tsx`: a Kanban of Task nodes via `buildKanban`
  grouped by status over the declared columns (`open`/`in_progress`/`blocked`/`done`), with column card
  counts; loading / error / empty surfaces from `status.tsx`. (FR-012, FR-016, FR-017, FR-018.)
- [x] T019 [P] [US1] Create `apps/web/src/components/table-view.tsx`: a sortable table of Task nodes via
  `buildTable` (Title / Status / Priority / Estimate), with header-click toggling asc/desc sort; loading /
  error / empty surfaces. (FR-013, FR-016, FR-017, FR-018.)
- [x] T020 [P] [US1] Create `apps/web/src/components/timeline-view.tsx`: a horizontal month timeline of Task
  nodes via `buildTimeline` (by start/due over `monthRange`), with a count of unscheduled tasks; loading /
  error / empty surfaces. (FR-014, FR-016, FR-017, FR-018.)
- [x] T021 [P] [US1] Create `apps/web/src/components/calendar-view.tsx`: a month calendar bucketing Task nodes
  by due date via `buildCalendar`, with a count of undated tasks; loading / error / empty surfaces. (FR-015,
  FR-016, FR-017, FR-018.)
- [x] T022 [US1] Create `apps/web/src/components/app-shell.tsx`: the routed shell — a header with the app name,
  nav links for the four views, the `WorkspaceSwitcher`, the role display and a sign-out button; `Routes`
  mapping `/board`/`/table`/`/timeline`/`/calendar` to the four views, `/` → `/board`, and `*` → `/board`.
  (FR-009.)

**Checkpoint**: A signed-in member sees their workspace tasks across all four views, fetched through the
shared client and rendered via the pure view-blocks, with no blank-screen on loading/empty/error — the MVP.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Make the component tests runnable in the gate and verify the full gate + build.

- [x] T023 Widen the root Vitest include glob in `vitest.config.ts` from `.test.ts` to `.test.{ts,tsx}` so
  React component tests run; component tests opt into jsdom via a per-file `// @vitest-environment jsdom`
  pragma while pure packages stay in the node environment. (FR-019, SC-006.)
- [x] T024 Confirm no view surface blank-screens: every view routes loading/empty/error through `status.tsx`
  (`Loading`/`Empty`/`ErrorBanner`), and `ErrorBanner` renders any thrown `ApiError`/error rather than crashing
  the tree. (SC-005; Principle IX — the "never blank-screen on an error" discipline.)
- [x] T025 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `invariants`
  projects (the WORKSPACE-PURGE invariant + the 2 component test files / 4 cases green), and a `vite build`
  of `apps/web`.
  Full gate green; merged `--no-ff` to main. (SC-006.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — scaffold the app first.
- **Foundational (Phase 2)**: Depends on Setup. `createRuntime` (T006) needs the session store (T005); the
  context provider (T007) needs the runtime type. These BLOCK all UI work — every component reads the runtime
  via context and the WORKSPACE-PURGE wiring lives here.
- **User Story 2 (Phase 3, P1)**: Depends on Foundational (session store + runtime + provider). Carries the
  named invariant (T009) and the sign-in/switch/sign-out UI.
- **User Story 1 (Phase 4, P1, MVP)**: Depends on Foundational; its views are reached through the shell, and
  the app root (T012, US2) chooses sign-in vs. shell — so the shell + views render only once US2's gating is
  in place. `useNodes` (T017) is the shared dependency of all four view components.
- **Polish (Phase 5)**: Depends on the component tests existing (the Vitest glob widening is what makes them
  run).

### User Story Dependencies

- **US2 (P1)**: Standalone after Foundational. Owns the sign-in gate, the workspace switcher, and the
  WORKSPACE-PURGE invariant that scopes US1's queries.
- **US1 (P1, MVP)**: After Foundational; mounts inside US2's shell and relies on the workspace context US2
  establishes. The visible product MVP.

### Within Each User Story

- Foundational: session store (T005) → runtime (T006) → context provider (T007); the test harness (T008) is
  independent.
- US1: `dates.ts` (T015) and `status.tsx` (T016) → `useNodes` (T017) → the four view components (T018–T021,
  parallel: different files) → the shell wiring them up (T022).
- The named invariant (T009) and component tests (T013/T014) were written to prove the behavior they cover.

### Parallel Opportunities

- **Setup**: T002, T003, T004 touch different files — run in parallel after T001 ([P]).
- **Foundational**: T008 (test harness) is independent of the T005→T006→T007 chain.
- **US1 views**: T018, T019, T020, T021 each touch a different component file — built in parallel ([P]) once
  `useNodes` (T017) and `status.tsx` (T016) exist.
- **US1 tests**: T013 (`app.unit.test.tsx`) and T014 (`board-view.unit.test.tsx`) are different files — [P].

---

## Implementation Strategy

### MVP First (foundation + the visible app)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US2 (gate + invariant) → Phase 4 US1 (four views).
2. STOP and VALIDATE: signed in, the four views render real workspace tasks; workspace switch / sign-out
   purges the cache.
3. Ship — the NovaFlow web app exists and is usable against a local sync-server.

### Named Safety Invariant

**Switching workspace (or signing out) purges the query cache** (WORKSPACE-PURGE) — tenant A's cached nodes
can never render under tenant B. Wired at runtime construction (`createRuntime` → `onContextChange:
queryClient.clear()`, `apps/web/src/lib/runtime.ts`) and proven by `apps/web/src/store/session.invariant.test.ts`
(INVARIANT WORKSPACE-PURGE), with a same-workspace switch asserted to be a non-churning no-op. The client
mirror of the backend tenant-isolation invariant (NovaFlow constitution Principle II; frontend Article 3).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This epic creates ONE new app (`apps/web`), NO new package, NO backend route, and NO migration.
- All node data flows through the shared `NovaFlowClient.query` and all view-models through
  `@novaflow/view-blocks`; React components are thin presentation (Principle X / frontend Article 7).
- The lone cross-cutting infra edit is the root Vitest glob (`.test.ts` → `.test.{ts,tsx}`); component tests
  opt into jsdom per-file, pure packages stay node-environment.
- As-built: every checkbox is complete; the feature is built, gate-green, and merged to main.
