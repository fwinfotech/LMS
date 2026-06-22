# Tasks: Collaborative Yjs Doc Editor over REST

**Feature Branch**: `026-web-doc-editor`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/026-web-doc-editor/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **CONVERGENCE —
two sessions editing the same document and exchanging ops over REST converge to the same text**
(`apps/web/src/lib/doc-sync.invariant.test.ts`; Constitution Principle IV). This is a pure-client surface over
an injectable transport, so it ships unit + invariant tests with in-memory fakes (no DB-backed integration).

**Organization**: Tasks are grouped by user story so each story is independently testable. US1 (edit a
document collaboratively over HTTP) is the MVP and the feature's reason to exist; US2 (error discipline) is a
thin required guardrail on top. All tasks are marked complete because the feature is BUILT and merged
(commit `f93c7c2`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Make the browser-safe CRDT engine importable from `apps/web` and confirm the reuse surfaces
(the doc op endpoints, their client wrappers, the runtime context, and `ErrorBanner`) exist before building.
No new package, no migration, no new endpoint is introduced.

- [x] T001 Verify baseline gate is green before changes: `pnpm turbo run typecheck lint build` plus the
  Vitest `unit` + `integration` + `invariants` projects at repo root (`apps/web` baseline passing, no edits).
- [x] T002 [P] Add `@novaflow/crdt` as a `workspace:*` dependency of `apps/web` in
  `apps/web/package.json` so `@novaflow/crdt/browser` (the pg-free Yjs entry from feature 025) is importable
  by the web bundle (also reflected in `pnpm-lock.yaml`). (FR-011, Plan: shared-core/thin-shell.)
- [x] T003 [P] Confirm reuse surfaces exist and read their signatures (no edits): `DocState` / `StoredOp` /
  `Transport` in `packages/api-client/src/types.ts`; `NovaFlowClient.loadDoc` / `commitOp` / `listOps` in
  `packages/api-client/src/client.ts`; `createDoc` / `applyUpdate` / `captureUpdate` / `encodeState` /
  `text` / `Update` in `packages/crdt/src/browser.ts`; `useClient` in `apps/web/src/lib/runtime-context.tsx`;
  `ErrorBanner` in `apps/web/src/components/status.tsx`; `runtimeWith` in `apps/web/src/test-runtime.ts`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Build the framework-agnostic collaborative session — the engine BOTH the UI and the invariant
suite depend on. No component or routing work begins until the session and its diff exist and converge.

**⚠️ CRITICAL**: The `DocEditor` component (US1) cannot wire open/edit/poll until `DocSession` and
`applyTextDiff` exist; the CONVERGENCE invariant tests the same module directly.

- [x] T004 [US1] Create `apps/web/src/lib/doc-sync.ts`: define the `DocTransport` port (the
  `loadDoc`/`commitOp`/`listOps` slice of `NovaFlowClient`) and the browser-safe base64 helpers
  (`b64encode`/`b64decode` over `btoa`/`atob` and a char-code loop — NO Node `Buffer`). (FR-010, FR-013,
  Principle X.)
- [x] T005 [US1] In `apps/web/src/lib/doc-sync.ts`, implement `applyTextDiff(yt, oldStr, newStr)`: a minimal
  prefix/suffix diff that turns a whole-text replace into at most one `yt.delete(start, delCount)` + one
  `yt.insert(start, insert)` on the Yjs `Y.Text`; a no-op (`oldStr === newStr`) does nothing. (FR-004.)
- [x] T006 [US1] In `apps/web/src/lib/doc-sync.ts`, implement `DocSession` over `@novaflow/crdt/browser`
  (`createDoc`, `text`, `applyUpdate`, `captureUpdate`, `encodeState`):
  - `load()` — `transport.loadDoc(docId)`, apply the decoded base64 state, seed `throughSeq`, return text;
  - `setText(next)` — diff `current → next` into one op via `captureUpdate(applyTextDiff(...))`, return early
    if the update is empty, else `commitOp(...)` the base64 op **without advancing `throughSeq`** (FR-006);
  - `pull()` — `listOps(docId, throughSeq)`, apply each op, advance `throughSeq` to the max `serverSeq`,
    return merged text;
  - `text()` and `encoded()` helpers. (FR-002, FR-003, FR-004, FR-005, FR-006, FR-007.)

**Checkpoint**: The collaborative session converges over an injectable transport — the UI can be wired.

---

## Phase 3: User Story 1 - Edit a document collaboratively over HTTP (Priority: P1) 🎯 MVP

**Goal**: Mount a `/docs` editor that opens a document by id, decodes its state, binds the body to a
textarea that commits each edit as one minimal Yjs op, and poll-merges remote ops every 1.5s so two sessions
converge — without clobbering the active cursor and without hand-authoring any op.

**Independent Test**: Open a known doc id in the web app, type into the body, and confirm the edit is
committed as a base64 op to `POST /v1/docs/:docId/ops`; have a second session edit concurrently and confirm
both sessions, after pulling, show the same merged text.

### Tests for User Story 1

- [x] T007 [P] [US1] **NAMED SAFETY INVARIANT** — CONVERGENCE: add
  `apps/web/src/lib/doc-sync.invariant.test.ts` with an in-memory `DocTransport` doc-server fake and assert
  two sessions (alice, bob) that each type into the same empty doc concurrently (without first pulling), then
  both `pull()`, end with `A.text() === B.text()` containing both contributions. (FR-008, SC-002;
  Principle IV.)
- [x] T008 [P] [US1] In `apps/web/src/lib/doc-sync.invariant.test.ts`, add a sequential-accumulation case:
  one session applies successive edits (`'Hello'` → `'Hello World'`) and a FRESH session's `load()` returns
  the full accumulated text `'Hello World'`. (FR-003, SC-003.)
- [x] T009 [P] [US1] In `apps/web/src/lib/doc-sync.invariant.test.ts`, add `applyTextDiff` direct cases:
  insert (`'' → 'Hello'`), delete+insert (`'Hello' → 'Help'`), prefix replace (`'Help' → 'Yelp'`), and clear
  (`'Yelp' → ''`), asserting the resulting `Y.Text` after each. (FR-004.)
- [x] T010 [P] [US1] Add `apps/web/src/components/doc-editor.unit.test.tsx` (jsdom): with an in-memory
  `Transport` fake and `runtimeWith`, render `DocEditor` inside `RuntimeProvider`, enter a doc id, click
  **Open**, type into the body, and assert a `POST /v1/docs/:docId/ops` request fires carrying a string
  (base64) `op`, and the textarea retains the typed value. (FR-002, FR-005, SC-001.)

### Implementation for User Story 1

- [x] T011 [US1] Create `apps/web/src/components/doc-editor.tsx`: a `DocEditor` that takes `useClient()` as
  the transport, lets the member enter a doc id and **Open** (constructs a `DocSession` with a generated
  `web-xxxxxx` client id, calls `session.load()`, renders the text in a `<textarea aria-label="Document
  body">`), and fans `onChange` out to `session.setText(...)`. (FR-001, FR-002, FR-005, FR-013.)
- [x] T012 [US1] In `apps/web/src/components/doc-editor.tsx`, add the 1.5s `setInterval` poll that calls
  `session.pull()` and reflects merged text into the body **only when the textarea is not the active
  element** (`document.activeElement !== taRef.current`) so it never clobbers the user's cursor; clear the
  interval on unmount / doc change. (FR-007, FR-009, SC-002.)
- [x] T013 [US1] Wire the surface into the app in `apps/web/src/components/app-shell.tsx`: import `DocEditor`,
  add `['/docs', 'Docs']` to the nav array, and add `<Route path="/docs" element={<DocEditor />} />`.
  (FR-001.)
- [x] T014 [US1] Run the US1 suite (T007–T010) green and confirm the baseline gate stays green; confirm
  `vite build` bundles `@novaflow/crdt/browser` cleanly with no `pg`/`Buffer` reaching the bundle. (SC-005.)

**Checkpoint**: The `/docs` editor opens, edits, commits one op per change, and poll-merges remote ops to
convergence — the MVP that closes the "no collaborative doc editor" caveat.

---

## Phase 4: User Story 2 - Recover from a failed open or commit without a blank screen (Priority: P2)

**Goal**: Surface a typed error in a banner on a failed open or commit, swallow-and-retry a failed poll, and
never blank-screen or crash the SPA (Constitution IX).

**Independent Test**: Open a doc id the transport rejects and confirm an `ErrorBanner` renders (no blank
screen, no thrown render); trigger a failing commit while editing and confirm the banner appears without
losing the editor body.

### Implementation for User Story 2

- [x] T015 [US2] In `apps/web/src/components/doc-editor.tsx`, wrap `open` in try/catch and store the error in
  state; render the existing `ErrorBanner` from `apps/web/src/components/status.tsx` when an error is present;
  do not mount a broken editor body on a failed open. (FR-012, SC-004.)
- [x] T016 [US2] In `apps/web/src/components/doc-editor.tsx`, catch `session.setText(...)` rejections in the
  `onChange` handler and surface them via the same banner while keeping the member's local text; swallow
  poll-`pull()` rejections (`.catch(() => {})`) so a transient network error never crashes the editor and the
  next 1.5s poll retries. (FR-012, SC-004.)

**Checkpoint**: Every error path in this surface renders a banner and none blank-screens; a failed poll is
silently retried. US1 + US2 deliver a collaborative doc editor that is both convergent and error-safe.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final verification and gate confirmation across both stories.

- [x] T017 [P] Confirm no Node `Buffer` and no `pg`/`@novaflow/database` reach the web bundle: all op
  encode/decode uses `btoa`/`atob`, and the Yjs engine is imported from `@novaflow/crdt/browser`. (FR-010,
  FR-011, SC-005.)
- [x] T018 Run the full gate end-to-end: `pnpm turbo run typecheck lint build` plus the Vitest `unit` +
  `integration` + `invariants` projects (full gate green: 54 tasks, 163 unit/integration, 103 invariants),
  and confirm the `vite build` bundles `@novaflow/crdt/browser` cleanly.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. T002 (dependency add) precedes any
  `@novaflow/crdt/browser` import.
- **Foundational (Phase 2)**: Depends on Setup. `DocSession` + `applyTextDiff` (T004–T006) BLOCK the
  component (US1) and the invariant tests.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. The component (T011–T013) consumes
  `DocSession`; the invariant/unit tests (T007–T010) test it directly.
- **User Story 2 (Phase 4, P2)**: Depends on US1's component existing — it adds error-handling branches to
  `doc-editor.tsx`. Thin guardrail on top of the happy path.
- **Polish (Phase 5)**: Depends on both stories being complete.

### User Story Dependencies

- **US1 (P1)**: Standalone after Foundational. The feature's MVP and reason to exist.
- **US2 (P2)**: Layered on US1's `doc-editor.tsx`; not independently shippable (it has no surface of its own,
  it hardens US1's surface).

### Within Each User Story

- The framework-agnostic session (T004–T006) before the component (T011–T013).
- `applyTextDiff` (T005) before `setText` (T006), which depends on it.
- Tests (T007–T010) target the session directly and the component via jsdom; they pass with in-memory fakes.
- US2's error branches (T015–T016) edit the same `doc-editor.tsx` US1 created — serialize after T011–T013.

### Parallel Opportunities

- **Setup**: T002 (`apps/web/package.json`) and T003 (read-only surface confirmation) run in parallel ([P]).
- **Foundational**: T004–T006 are one file (`doc-sync.ts`) — serialized; T005 before T006.
- **US1 tests**: T007/T008/T009 (one file, `doc-sync.invariant.test.ts` — serialized against each other) run
  in parallel with T010 (a different file, `doc-editor.unit.test.tsx`).
- **US1 impl**: T013 (`app-shell.tsx`) is independent of T011/T012 (`doc-editor.tsx`) and can run alongside.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: open a doc on `/docs`, type, confirm one base64 op per edit and two-session
   convergence (the named invariant).
3. Ship — the collaborative doc editor caveat is closed.

### Incremental Delivery

1. Setup + Foundational → the convergent session exists.
2. US1 → test independently → ship (collaborative editing over HTTP, MVP).
3. US2 → harden US1's surface against error blank-screens → ship.

### Named Safety Invariant

**CONVERGENCE — two sessions editing the same document and exchanging ops over REST converge to the same
text** — proven by `apps/web/src/lib/doc-sync.invariant.test.ts` (T007), run by the repo-wide Vitest
`invariants` project as part of the hard gate. The invariant caught a real op-ordering bug (committing
advanced the seen-sequence cursor past an unpulled concurrent op); the fix is that only `pull()` advances the
cursor and the local op is re-applied idempotently by Yjs on the next pull. (Constitution Principle IV.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates NO new package, NO migration, NO new endpoint, and NO new persistence: it consumes the
  existing doc op endpoints, `@novaflow/api-client`, and `@novaflow/crdt/browser` (feature 025) unchanged.
- Live WebSocket presence/awareness is intentionally deferred — the backend ws server is not built; this is
  poll-based near-realtime over HTTP.
- All tasks are marked `[x]` because the feature is built and merged (commit `f93c7c2`); this tasks.md is an
  as-built backfill of the work that was performed.
