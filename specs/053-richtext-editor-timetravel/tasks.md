# Tasks: Rich-Text Collaborative Editor & Document Time-Travel

**Input**: Design documents from `/specs/053-richtext-editor-timetravel/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED. The NovaFlow constitution mandates >=1 named safety invariant per feature plus unit/integration coverage. Test tasks below are not optional.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Safety Invariants This Epic Proves

This feature names and proves the following safety invariants (each has a dedicated `*.invariant.test.ts` task in a Vitest `invariants` project):

- **INV-PREVIEW-READ-ONLY** — Previewing any historical version appends zero `crdt_ops` and creates zero new history entries; the live document and its op log are byte-identical before and after any number of preview interactions (FR-015, SC-005).
- **INV-RICH-CONVERGENCE** — Two clients applying disjoint rich-text (`Y.XmlFragment`) edits converge to byte-identical document state regardless of op-application order; a remote op merges without discarding the local in-progress edit (FR-009, FR-010, SC-003).
- **INV-RESTORE-NON-DESTRUCTIVE** — A restore of a rich document appends exactly one new op that reconstructs the prior state, leaving all prior history intact and itself reversible; restore never rewrites history (FR-018, SC-006). Extends the existing time-travel invariant to the `Y.XmlFragment` body.
- **INV-RICH-ROUNDTRIP** — Structured content persisted as ops and reconstructed/rendered is structure-identical with no raw-markup leakage (FR-006, SC-002).
- **INV-WORKSPACE-ISOLATION** — A workspace-B caller cannot load/op/history/preview/diff/restore a workspace-A `docId` across every path of this feature (FR-021, SC-009).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1/US2/US3/US4); `[FND]`/`[SET]`/`[POL]` for non-story phases
- Every task lists an exact NovaFlow file path

## Path Conventions

NovaFlow monorepo root: `/Users/fwinfotech/NovaFlow`. Domain logic lives in framework-agnostic `packages/*`; the web SPA in `apps/web`; the API in `apps/sync-server`. Sync-server integration tests live alongside source as `apps/sync-server/src/*.integration.test.ts` (existing convention). Vitest projects: `unit` / `integration` / `invariants`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the one new package and its build wiring before any logic lands.

- [ ] T001 [SET] Scaffold the new framework-agnostic package directory `packages/rich-text/` (mirroring `packages/view-blocks/`): create `packages/rich-text/package.json` (name `@novaflow/rich-text`, private, `type: module`, `exports`/`main`/`types` to `dist`, scripts `typecheck`/`lint`/`build`), `packages/rich-text/tsconfig.json`, and `packages/rich-text/tsup.config.ts`. No React dependency.
- [ ] T002 [SET] Create the package barrel `packages/rich-text/src/index.ts` (empty re-export shell to be filled by US1 modules) and register `@novaflow/rich-text` as a workspace dependency where consumed (`apps/web/package.json`, `packages/temporal/package.json` if it renders text fallback). Run `pnpm install` so the workspace symlink resolves.
- [ ] T003 [P] [SET] Add the web editor dependencies to `apps/web/package.json`: TipTap v2 (ProseMirror), `y-prosemirror`, and a strict HTML sanitizer (DOMPurify). Pin versions; do not add them to any framework-agnostic package. Run `pnpm install`.

**Checkpoint**: `pnpm -w build` resolves the new package and `@novaflow/rich-text` imports type-check empty.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Domain extensions that EVERY user story depends on — the shared schema/renderer, the `xml` CRDT accessor, the structure-preserving restore, and hardened version validation. No user-story UI can begin until these exist.

**CRITICAL**: No US1/US2/US3/US4 work can begin until this phase is complete.

- [ ] T004 [FND] Define the supported rich-text schema (block set: paragraph, h1–h3, bulleted list, numbered list, code block; inline set: bold, italic, inline code, link-with-url) as a single ProseMirror/Yjs-compatible schema in `packages/rich-text/src/schema.ts`. Export it from `packages/rich-text/src/index.ts`.
- [ ] T005 [P] [FND] Implement the shared `doc-state -> sanitized HTML` renderer in `packages/rich-text/src/render-html.ts` (used by the live editor mirror, the historical preview, and the diff). Export from index.
- [ ] T006 [P] [FND] Implement the shared `doc-state -> plain text` renderer in `packages/rich-text/src/render-text.ts` (diff/mobile fallback). Export from index.
- [ ] T007 [P] [FND] Implement the paste/import coercion + sanitizer in `packages/rich-text/src/sanitize.ts`: strict allow-list to the supported set, no `<script>`, no remote-loading `src`, link schemes limited to http(s)/mailto; unsupported nodes/marks are coerced or dropped, never persisted as executable/remote markup. Export from index.
- [ ] T008 [FND] Extend the Yjs adapter with an `xml(doc, name)` accessor returning the document's `Y.XmlFragment` in `packages/crdt/src/yjs-adapter.ts`; re-export it from `packages/crdt/src/index.ts` and `packages/crdt/src/browser.ts` so both server and browser builds see it. (Depends on nothing in rich-text; can run alongside T004–T007.)
- [ ] T009 [FND] Generalize temporal restore from text-only to structure-preserving in `packages/temporal/src/temporal-service.ts`: add `restoreDoc(...)` that reconstructs the full prior state (including the `Y.XmlFragment` body via the new `xml` accessor) as exactly one appended op, non-destructive; keep `restoreText` working for plain docs. (Depends on T008.)
- [ ] T010 [FND] Harden version-param validation in `apps/sync-server/src/routes.ts` for `GET /v1/docs/:docId/at/:version` and `POST /v1/docs/:docId/restore`: reject `NaN` / non-integer / negative / out-of-range with a typed `ValidationFailedError` (422, `VALIDATION_FAILED`) instead of coercing via `Number(...)`; never 500, never silently fall back to the current version. Route shapes and `{ data, meta }` envelope unchanged. (Depends on T009 so restore routing reflects the generalized service.)
- [ ] T011 [P] [FND] Unit-test the shared schema in `packages/rich-text/src/schema.unit.test.ts` (the supported block/inline set is exactly as specified; nothing outside the set is admitted). Vitest `unit` project. (Depends on T004.)

**Checkpoint**: `@novaflow/rich-text` exports a schema + renderers + sanitizer; `@novaflow/crdt` exposes `xml`; `@novaflow/temporal` exposes `restoreDoc`; the version endpoints reject invalid versions with a typed code. User stories may now proceed.

---

## Phase 3: User Story 1 — Read and write a formatted document (Priority: P1) 🎯 MVP

**Goal**: Replace the plain `<textarea>` with a WYSIWYG editor over Yjs ops: apply block/inline formats via toolbar + shortcuts, persist as binary ops, round-trip with identical structure, empty-doc canvas, sanitized paste.

**Independent Test**: Open a fresh document, apply each supported format through the toolbar/shortcuts, reload, and confirm the rendered structure survives a round-trip through the op endpoints (persisted state, not local component state).

### Tests for User Story 1 (write first; ensure they FAIL before implementation)

- [ ] T012 [P] [US1] Unit-test the renderer round-trip + no raw-markup leakage in `packages/rich-text/src/render.unit.test.ts` (Vitest `unit`): each supported format renders to expected structure; no markup symbols leak.
- [ ] T013 [P] [US1] Unit-test paste sanitization in `packages/rich-text/src/sanitize.unit.test.ts` (Vitest `unit`): `<script>` stripped, remote `src` removed, non-http(s)/mailto link schemes dropped, unsupported nodes coerced — document never corrupted.
- [ ] T014 [US1] **INVARIANT** `INV-RICH-ROUNDTRIP` in `packages/rich-text/src/roundtrip.invariant.test.ts` (Vitest `invariants`): content persisted as `Y.XmlFragment` ops, reconstructed, and rendered is structure-identical with zero raw-markup leakage (FR-006, SC-002). (Depends on T008 for the `xml` accessor.)
- [ ] T015 [P] [US1] Extend `apps/web/src/components/doc-editor.unit.test.tsx` (Vitest `unit`): applying each block/inline format via the editor produces the expected formatted state; opening a doc with no ops shows an empty editable canvas without error (FR-008); pasted external content is sanitized.

### Implementation for User Story 1

- [ ] T016 [US1] Extend the web doc session to a rich session over `Y.XmlFragment` in `apps/web/src/lib/doc-sync.ts`: load/commit/pull binary updates for the rich body via the existing op endpoints (`loadDoc`/`commitOp`/`listOps` from `@novaflow/api-client`); keep the plain-text path for back-compat. Edits stay binary; no scalar back-channel, no hand-built ops (FR-005, FR-012). (Depends on T008.)
- [ ] T017 [US1] Rewrite the editor component `apps/web/src/components/doc-editor.tsx`: a TipTap/ProseMirror WYSIWYG bound via `y-prosemirror` to the rich `DocSession` from T016, using the `@novaflow/rich-text` schema; toolbar affordance + keyboard shortcuts for all block/inline formats (FR-001–FR-004); empty-doc canvas (FR-008); wrap in the existing `ErrorBoundary`/`ErrorBanner` so failures never blank-screen (FR-023). (Depends on T004, T016.)
- [ ] T018 [US1] Wire paste handling in `apps/web/src/components/doc-editor.tsx` to run pasted/imported HTML through `@novaflow/rich-text/sanitize` before it enters the document (FR-007). (Depends on T007, T017.)
- [ ] T019 [P] [US1] Add the thin React render wrapper `apps/web/src/components/rich-view.tsx` around `@novaflow/rich-text` `render-html`, rendering sanitized HTML safely (no `dangerouslySetInnerHTML` of unsanitized content). Shared by US2 preview and US4 diff. (Depends on T005, T007.)

**Checkpoint**: A user can author a fully formatted document, reload, and see identical structure; paste is sanitized; empty docs open cleanly. MVP is demonstrable without time-travel or concurrency.

---

## Phase 4: User Story 2 — Preview a historical version before restoring (Priority: P1)

**Goal**: Turn time-travel from blind restore into preview-then-restore: select any version, see its rendered content (read-only) from `GET /v1/docs/:docId/at/:version`, then optionally restore; restore stays a non-destructive new op and is gated to write-capable roles.

**Independent Test**: Build a doc with several distinct versions via the op endpoints, open time-travel, click each version, confirm the previewed content matches `GET /v1/docs/:docId/at/:version` for that version with no write occurring.

### Tests for User Story 2 (write first; ensure they FAIL before implementation)

- [ ] T020 [US2] **INVARIANT** `INV-PREVIEW-READ-ONLY` in `apps/web/src/lib/doc-sync.invariant.test.ts` (Vitest `invariants`): repeatedly previewing versions via the `docAt` path appends zero ops and adds zero history entries; live doc + op log unchanged (FR-015, SC-005). (Depends on T016.)
- [ ] T021 [P] [US2] **INVARIANT** `INV-RESTORE-NON-DESTRUCTIVE` extended for rich docs in `packages/temporal/src/temporal-service.invariant.test.ts` (Vitest `invariants`): `restoreDoc` on a rich `Y.XmlFragment` appends exactly one op, leaves prior history intact and reversible, never rewrites history (FR-018, SC-006). (Depends on T009.)
- [ ] T022 [P] [US2] **INVARIANT** `INV-WORKSPACE-ISOLATION` + typed-error-on-bad-version in `apps/sync-server/src/docs-version-validation.integration.test.ts` (Vitest `integration`): invalid version (NaN/non-integer/negative/out-of-range) on `at/:version` and `restore` returns `VALIDATION_FAILED` (422), never 500, never current-version fallback (FR-020, SC-008); a workspace-B caller cannot reach a workspace-A doc's `at`/`history`/`restore` (FR-021, SC-009). (Depends on T010.)
- [ ] T023 [P] [US2] Unit-test the rewritten time-travel UI in `apps/web/src/components/time-travel.unit.test.tsx` (Vitest `unit`): selecting a version renders its preview; switching versions updates the preview; preview emits zero ops; restore is disabled/hidden for a read-only role; an invalid version surfaces an error banner, not a blank screen or current-version fallback.

### Implementation for User Story 2

- [ ] T024 [US2] Add a read-only preview fetch path to `apps/web/src/lib/doc-sync.ts` that calls `docAt()` from `@novaflow/api-client` and returns reconstructed doc state for rendering — strictly read-only, appends nothing (FR-014, FR-015). (Depends on T016.)
- [ ] T025 [US2] Rewrite `apps/web/src/components/time-travel.tsx`: version-history list (version/seq, lamport, originating client, timestamp) (FR-013) plus a read-only PREVIEW pane that renders the selected version via `rich-view.tsx` using the same renderer as the live editor (FR-016); on an invalid/out-of-range version show the typed error via `ErrorBanner`, never current-version fallback (FR-020, FR-023). (Depends on T010, T019, T024.)
- [ ] T026 [US2] Wire the Restore action in `apps/web/src/components/time-travel.tsx` to `POST /v1/docs/:docId/restore` via `restore()` from `@novaflow/api-client`; hide/disable the Restore button for read-only roles (UI affordance only — server stays sole authority via `node:update`) (FR-018, FR-019, FR-022). (Depends on T025.)
- [ ] T027 [P] [US2] Add an explicit "no history" empty state to `apps/web/src/components/time-travel.tsx` for documents with no ops (edge case: empty/never-edited document). (Depends on T025.)

**Checkpoint**: Blind restore is eliminated — any version is previewable read-only before restoring; restore is non-destructive and role-gated; invalid versions surface typed errors.

---

## Phase 5: User Story 3 — Edit the same document concurrently and converge (Priority: P2)

**Goal**: Extend convergence guarantees from plain text to rich `Y.XmlFragment` content over the poll-based op exchange: disjoint concurrent rich edits both survive and converge order-independently; remote ops merge without clobbering local in-progress edits; offline edits replay exactly once.

**Independent Test**: Drive two editor sessions against one document, apply disjoint rich edits in each, let ops exchange, assert both sessions render byte-identical structured content regardless of op-application order.

### Tests for User Story 3 (write first; ensure they FAIL before implementation)

- [ ] T028 [US3] **INVARIANT** `INV-RICH-CONVERGENCE` extended in `apps/web/src/lib/doc-sync.invariant.test.ts` (Vitest `invariants`): two sessions with disjoint rich edits converge to byte-identical `Y.XmlFragment` state independent of op order; an incoming remote op merges without discarding the local in-progress edit (FR-009, FR-010, SC-003). (Extends the file from T020; depends on T016.)
- [ ] T029 [P] [US3] Extend the CRDT convergence invariant for rich `Y.XmlFragment` in `packages/crdt/src/convergence.invariant.test.ts` (Vitest `invariants`): order-independent merge of `Y.XmlFragment` updates yields identical state (domain-level proof backing FR-009). (Depends on T008.)

### Implementation for User Story 3

- [ ] T030 [US3] Ensure remote-op application in `apps/web/src/lib/doc-sync.ts` merges incoming binary updates into the live `Y.XmlFragment` without resetting the editor selection or dropping the local in-progress transaction (FR-010); reuse the existing ~1.5 s poll cadence. (Depends on T016.)
- [ ] T031 [US3] Confirm offline/queued rich edits replay to exactly one effect each on reconnect through the existing `@novaflow/api-client` `sync-engine`/`offline-queue` path; adjust `apps/web/src/lib/doc-sync.ts` only if the rich body needs an explicit hook (FR-011). (Depends on T016, T030.)

**Checkpoint**: Concurrent rich editing converges deterministically and offline edits replay exactly once, all over the existing poll-based op endpoints.

---

## Phase 6: User Story 4 — Compare a historical version against the current document (Priority: P3)

**Goal**: Show a readable added/removed diff between a selected historical version and the current document, using the shared rich-text renderer; "no differences" when identical.

**Independent Test**: Construct two known versions with a specific delta, select the older one in time-travel, confirm the rendered diff highlights exactly the added and removed content relative to the current version.

### Tests for User Story 4 (write first; ensure they FAIL before implementation)

- [ ] T032 [P] [US4] Unit-test the rich diff in `packages/rich-text/src/diff.unit.test.ts` (Vitest `unit`): added vs removed content correctly distinguished between two doc states; identical states report no differences (FR-017).

### Implementation for User Story 4

- [ ] T033 [US4] Implement the rich added/removed diff between two doc states in `packages/rich-text/src/diff.ts` and export it from `packages/rich-text/src/index.ts` (FR-017). (Depends on T004, T005.)
- [ ] T034 [US4] Add the comparison view to `apps/web/src/components/time-travel.tsx`: render the diff (via `diff.ts` + `rich-view.tsx`) between the selected historical version and the current document, distinguishing additions/removals and showing an explicit "no differences" state (FR-017). (Depends on T025, T033.)

**Checkpoint**: All user stories independently functional; the time-travel decision is informed by a readable diff.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Performance, large-document degradation, docs, and end-to-end validation across stories.

- [ ] T035 [P] [POL] Verify/tune preview-render performance to meet SC-007 (<1 s for a typical multi-page document) and add large-document graceful degradation (virtualized/streamed rendering) in `apps/web/src/components/doc-editor.tsx` and `apps/web/src/components/rich-view.tsx` so a very large document never freezes the tab (edge case).
- [ ] T036 [P] [POL] Author `specs/053-richtext-editor-timetravel/quickstart.md`: run the editor + preview locally and drive two sessions to convergence (validates US1–US3 manually).
- [ ] T037 [POL] Run `specs/053-richtext-editor-timetravel/quickstart.md` end-to-end and run the full Vitest suite (`unit`/`integration`/`invariants`); confirm all named invariants pass and SC-001…SC-009 hold.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1, T001–T003)**: No dependencies — start immediately.
- **Foundational (Phase 2, T004–T011)**: Depends on Setup. BLOCKS all user stories.
- **User Story 1 (Phase 3, T012–T019)**: Depends on Foundational. No dependency on other stories. 🎯 MVP.
- **User Story 2 (Phase 4, T020–T027)**: Depends on Foundational; reuses `rich-view.tsx` (T019) and the rich `DocSession` (T016) from US1. Independently testable against the `at/:version` endpoint.
- **User Story 3 (Phase 5, T028–T031)**: Depends on Foundational and on US1's rich `DocSession` (T016) — you cannot collaboratively edit formatting the editor cannot produce.
- **User Story 4 (Phase 6, T032–T034)**: Depends on Foundational and on US2's time-travel rewrite (T025) + the shared renderer (T005). P3 enhancement — does not block US1/US2/US3.
- **Polish (Phase 7, T035–T037)**: Depends on all targeted user stories being complete.

### Key Cross-Task Edges

- T008 (`xml` accessor) → T009 (`restoreDoc`), T014, T016, T029.
- T009 (`restoreDoc`) → T010 (route hardening), T021.
- T010 (version validation) → T022, T025.
- T016 (rich `DocSession`) → T017, T020, T024, T028, T030, T031.
- T004/T005/T007 (schema/renderer/sanitizer) → T017, T019, T033.
- T019 (`rich-view.tsx`) → T025, T034.
- T025 (time-travel rewrite) → T026, T027, T034.

### Within Each User Story

- Tests are written first and must FAIL before the implementation tasks in that story.
- Domain/package tasks precede the React components that consume them.
- Each story is completable and testable before moving to the next priority.

### Parallel Opportunities

- **Setup**: T003 [P] runs alongside T001/T002.
- **Foundational**: T005, T006, T007 [P] run together (distinct files); T011 [P] runs once T004 lands; T008 [P] runs alongside the rich-text modules (different package).
- **US1 tests**: T012, T013, T015 [P] in parallel; T014 after T008. T019 [P] runs alongside T017/T018 (different file).
- **US2 tests**: T021, T022, T023 [P] in parallel (distinct files/packages); T027 [P] alongside T026.
- **US3**: T029 [P] (crdt package) runs alongside the web-side T028.
- **US4**: T032 [P] alongside other story tests.
- **Polish**: T035, T036 [P] in parallel; T037 last.
- With capacity, once Foundational completes, US1/US2 (both P1) and the domain-side of US3/US4 can be staffed in parallel; only the shared `time-travel.tsx` file (T025/T026/T027/T034) and `doc-sync.ts` (T016/T024/T030/T031) serialize within their respective stories.

### MVP

Setup → Foundational → User Story 1 (T001–T019) delivers a usable, demonstrable formatted-document editor. Add US2 for safe time-travel preview, US3 for collaboration, US4 for diff.
