# Tasks: Temporal Graph — Time-Travel, Diff & Non-Destructive Restore

**Feature Branch**: `011-temporal`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was completed and merged in commit
`1f544bb` ("011-temporal: time-travel — as-of, diff, non-destructive restore (Art. V, PRD §7)").

**Input**: Design documents from `/specs/011-temporal/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED and shipped. The constitution mandates at least one named safety-invariant test plus
unit/integration coverage (Vitest projects `unit` / `integration` / `invariants`). The named safety invariant
guarding this feature is **TIME-TRAVEL: as-of reconstructs each historical state; restore adds an op (history
intact, reversible)** (Constitution Principles V & IV), shipped as
`packages/temporal/src/time-travel.invariant.test.ts`. DB-backed tests skip cleanly via
`describe.skipIf(!hasTestDb)` when `TEST_DATABASE_URL` is unset. 129 tests green total at merge.

**Organization**: Tasks are grouped by user story so each story is independently testable. US1 (as-of
reconstruction + timeline) is the foundational primitive and the MVP; US3 (non-destructive restore) is the
headline Art. V safety property and depends on US1; US2 (diff) is pure composition over US1.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies).
- **[Story]**: Which user story this task belongs to (US1, US2, US3).
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.
- All checkboxes are `[x]` — this feature is built and merged.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/temporal` package over existing workspace packages — no new table,
no migration, no third-party dependency.

- [x] T001 Create the `@novaflow/temporal` package: `packages/temporal/package.json` (private ESM package
  depending on `@novaflow/crdt`, `@novaflow/database`, `@novaflow/shared-kernel` via `workspace:*`),
  `packages/temporal/tsconfig.json` (extends `../../tsconfig.base.json`, `types: ["node"]`), and
  `packages/temporal/tsup.config.ts` (esm, `dts`, `clean`, `sourcemap`, `target: node20`).
- [x] T002 [P] Add `@novaflow/temporal` to `apps/sync-server/package.json` dependencies and lock the new
  workspace package in `pnpm-lock.yaml`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Surface the server-assigned op timestamp on the CRDT op log — timestamp time-travel (US1
`asOfTimestamp`) and the history timeline both depend on it. This is the only change to `@novaflow/crdt` and
must land before the temporal service can read `created`.

**⚠️ CRITICAL**: `TemporalService.history` and `asOfTimestamp` cannot work until `StoredOp.created` exists
and `PgOpLogStore` selects it.

- [x] T003 [US1] Add `created: string` (ISO-8601 server-assigned op time) to the `StoredOp` interface in
  `packages/crdt/src/op-log.ts`, documented as used by time-travel (PRD §7). (FR-010.)
- [x] T004 [US1] In `packages/crdt/src/pg-op-log.ts`: add `created` to the `OpRow` shape, add an `iso(...)`
  helper that normalizes a `Date | string` to an ISO string, include `created` in `toStoredOp`, and add
  `created` to the `RETURNING` clause of `append` and the `SELECT` of `listOps` so every `StoredOp` carries
  the server-assigned timestamp. (FR-010.)
- [x] T005 [P] [US1] Update the `StoredOp` test fixture in `packages/crdt/src/op-log.unit.test.ts` to include
  the new `created` field (keeps the bounded-local-log unit suite green with the extended shape).

**Checkpoint**: Every `StoredOp` carries `created`; the op log is timeline- and timestamp-ready.

---

## Phase 3: User Story 1 - Reconstruct a document's exact historical state (Priority: P1) 🎯 MVP

**Goal**: `TemporalService` over the `OpLogStore` port that reconstructs exact CRDT state as-of a version
(snapshot-anchored) or a timestamp, and exposes the op-log timeline for scrubbing.

**Independent Test**: Append 'a','b','c' one-char-per-op to a fresh doc, capture each `server_seq`, and
confirm as-of reconstruction yields exactly `a`, `ab`, `abc`.

### Implementation for User Story 1

- [x] T006 [US1] Create `packages/temporal/src/temporal-service.ts` with `TemporalService` constructed from
  an injected `OpLogStore` (Principle X), and the `HistoryEntry` interface (`serverSeq`, `lamport`,
  `clientId`, `created`).
- [x] T007 [US1] Implement `history(docId)`: `store.listOps(docId, 0)` mapped to `HistoryEntry[]` in ascending
  `server_seq` order. (FR-004.)
- [x] T008 [US1] Implement `asOfVersion(docId, version)`: create a fresh doc; load `store.latestSnapshot`; if
  a snapshot exists AND its `version <= version`, apply its state and set the starting point to the snapshot
  version (else replay from the beginning); apply every op with `server_seq <= version` (filtered from
  `listOps(docId, since)`); return the reconstructed doc. (FR-001, FR-002.)
- [x] T009 [US1] Implement `asOfTimestamp(docId, isoTimestamp)`: from `listOps(docId, 0)`, take the highest
  `server_seq` whose `created <= isoTimestamp` (reduce-max, default 0), then delegate to `asOfVersion`.
  (FR-003.)

**Checkpoint**: Exact as-of-version / as-of-timestamp reconstruction + the history timeline exist — the
time-travel MVP. US2 (diff) and US3 (restore) build on this.

---

## Phase 4: User Story 2 - See what changed between two versions (Priority: P2)

**Goal**: Diff a text or ordered-list field between two versions by reconstructing both endpoints and
comparing.

**Independent Test**: On a doc that grew from `a` (v1) to `abc` (v3), `diffTextDoc(docId, v1, v3)` returns
`{ before: 'a', after: 'abc', changed: true }`.

### Implementation for User Story 2

- [x] T010 [P] [US2] Create `packages/temporal/src/diff.ts`: pure `diffText(before, after) → TextDiff`
  (`{ before, after, changed: before !== after }`) and `diffArray(before, after) → ArrayDiff<T>` (set-style
  added/removed keyed by value, objects compared by JSON). (FR-005, FR-006.)
- [x] T011 [US2] Add `diffTextDoc(docId, fromVersion, toVersion, name='content')` to `TemporalService`:
  reconstruct each endpoint via `asOfVersion`, read `text(doc, name).toString()`, return `diffText(...)`.
  (FR-005.)
- [x] T012 [US2] Add `diffListDoc<T>(docId, name, fromVersion, toVersion)` to `TemporalService`: reconstruct
  each endpoint, read `list(doc, name).toArray()`, return `diffArray(...)`. (FR-006.)
- [x] T013 [P] [US2] **Unit tests** — `packages/temporal/src/diff.unit.test.ts`: `diffArray(['a','b'],
  ['b','c'])` is `{ added: ['c'], removed: ['a'] }`; `diffText('hi','ho').changed` is true and
  `diffText('x','x')` is `{ before:'x', after:'x', changed:false }`. (SC-004.)

**Checkpoint**: "What changed since" is available for text and list fields.

---

## Phase 5: User Story 3 - Restore a prior version without rewriting history (Priority: P1)

**Goal**: Restore a doc's text to a prior version by appending a NEW op — non-destructive, auditable,
reversible. The headline Art. V safety property.

**Independent Test**: With ops at v1 (`a`), v2 (`ab`), v3 (`abc`), restore to v1 → log grows by exactly one
op, current state is `a`, state at v3 still `abc`; restore to v3 → current state is `abc` again.

### Implementation for User Story 3

- [x] T014 [US3] Add `restoreText(workspaceId, docId, version, clientId, name='content')` to `TemporalService`:
  reconstruct the target version's text via `asOfVersion`; rebuild the current doc by replaying all ops; inside
  `captureUpdate` delete the current text and insert the old text; if the captured update is empty return
  `null` (no-op, FR-008); otherwise `store.append({ workspaceId, docId, op: update, clientId })` and return
  the new `StoredOp`. Deletes/rewrites NOTHING in the log. (FR-007, FR-008, FR-009.)

### Tests for User Story 3 — NAMED SAFETY INVARIANT

- [x] T015 [US3] **NAMED SAFETY INVARIANT** — "TIME-TRAVEL: as-of reconstruction + non-destructive restore":
  `packages/temporal/src/time-travel.invariant.test.ts` (invariants project, `describe.skipIf(!hasTestDb)`,
  real `PgOpLogStore` over a test pool). Seeds 'a','b','c' one-char-per-op and asserts: (a) `asOfVersion`
  reconstructs `a`/`ab`/`abc` at v1/v2/v3 (FR-001, SC-001); (b) `restoreText` to v1 adds exactly one op
  (`afterOps.length === beforeCount + 1`), makes current state `a`, leaves v3 still `abc` (history intact),
  and restoring to v3 makes current `abc` again (reversible) (FR-007, FR-009, SC-002, SC-003); (c)
  `diffTextDoc(v1, v3)` is `{ before:'a', after:'abc', changed:true }` (SC-004). (Constitution V & IV.)

**Checkpoint**: Restore is proven non-destructive and reversible against a real Postgres op log — Art. V is
satisfied with a named invariant.

---

## Phase 6: HTTP Surface & Cross-Cutting Concerns

**Purpose**: Wire the time-travel routes into the sync-server with envelope, validation, and authorization,
plus the route-level integration test and the package barrel.

- [x] T016 [US1] Add the package barrel `packages/temporal/src/index.ts`: re-export `TemporalService` and
  `HistoryEntry`, and `diffArray`/`diffText` plus the `ArrayDiff`/`TextDiff` types.
- [x] T017 [US1] In `apps/sync-server/src/routes.ts`: import `TemporalService`, construct it from the existing
  `PgOpLogStore`, and wire `GET /v1/docs/:docId/history` → `requirePrincipal` → `envelope(temporal.history)`.
  (FR-011, FR-012, FR-014.)
- [x] T018 [US1] Wire `GET /v1/docs/:docId/at/:version` in `apps/sync-server/src/routes.ts`:
  `requirePrincipal`, `temporal.asOfVersion(docId, Number(version))`, return
  `envelope({ docId, version, state: b64encode(encodeState(doc)) })`. (FR-011, FR-014.)
- [x] T019 [US3] Wire `POST /v1/docs/:docId/restore` in `apps/sync-server/src/routes.ts` with a Fastify body
  schema (`required: ['version','clientId']`, `version: integer`, `clientId: string`,
  `additionalProperties: false`), `requirePrincipal`, `policy.assertCan(policyPrincipal(p), 'node:update')`,
  call `temporal.restoreText(p.workspaceId, docId, version, clientId)`, return
  `envelope({ restored: restored !== null })`. (FR-007, FR-011, FR-012, FR-013, FR-014, SC-006.)
- [x] T020 [P] [US1] **Integration test** — `apps/sync-server/src/temporal-routes.integration.test.ts`
  (`describe.skipIf(!hasTestDb)`, real app + pool): POST a doc op, GET `/history` (200, one entry carrying
  `created`), GET `/at/:version` and materialize the base64 state to confirm the reconstructed text equals
  the appended text. (FR-004, FR-011, FR-014.)

---

## Phase 7: Polish & Gate

- [x] T021 Run the full gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration` +
  `invariants` projects — 129 tests green at merge.
- [x] T022 Record the deferred scope in the commit: doc-level (CRDT) temporal is complete; workspace/node-level
  NovaQL `asOf` needs node-version history and is a follow-up (nodes are LWW-updated in place, not yet routed
  through the op log).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the new package + dependency wiring.
- **Foundational (Phase 2)**: Depends on Setup. `StoredOp.created` (T003/T004) BLOCKS `history`/`asOfTimestamp`.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (`created`) for `history`/`asOfTimestamp`;
  `asOfVersion` itself needs only the op log.
- **User Story 2 (Phase 4, P2)**: Depends on US1 (`asOfVersion`) — diff reconstructs both endpoints.
- **User Story 3 (Phase 5, P1)**: Depends on US1 (`asOfVersion` to reconstruct the target text). The named
  invariant (T015) also exercises US1 reconstruction and US2 diff.
- **HTTP Surface (Phase 6)**: Depends on US1/US3 service methods existing.
- **Polish (Phase 7)**: After everything.

### Within Each User Story

- Foundational `created` (T003/T004) before US1 `history`/`asOfTimestamp` (T007/T009).
- `asOfVersion` (T008) before diff (T011/T012) and before restore (T014).
- `diff.ts` (T010) before the methods that call it (T011/T012) and its unit test (T013).
- `restoreText` (T014) before its named invariant (T015) and before the restore route (T019).
- The package barrel (T016) and routes (T017–T019) after the service methods exist.

### Parallel Opportunities

- T002 (sync-server dep + lockfile) runs alongside the package scaffolding.
- T005 (crdt unit fixture) is independent of the temporal service work.
- T010 (`diff.ts`) and T013 (its unit test) are independent of the service-method wiring.
- T020 (route integration test) is independent of T021's gate run.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (`created`) → Phase 3 US1.
2. STOP and VALIDATE: as-of-version / as-of-timestamp reconstruct exact historical state; history timeline
   scrubs.
3. The doc layer is now time-travellable.

### Incremental Delivery

1. Setup + Foundational → op log carries `created`.
2. US1 → as-of reconstruction + timeline (MVP).
3. US2 → diff (what changed since).
4. US3 → non-destructive, reversible restore — the Art. V headline, proven by the named invariant.
5. Phase 6 → HTTP routes (history / at / restore).

### Named Safety Invariant

**TIME-TRAVEL: as-of reconstructs each historical state; restore adds an op (history intact, reversible)** —
proven in `packages/temporal/src/time-travel.invariant.test.ts` against a real `PgOpLogStore`. (Constitution
Principles V & IV.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This epic creates ONE new package (`@novaflow/temporal`), NO migration, NO new table, and NO new
  third-party dependency; it reuses the existing append-only op log, snapshots, CRDT adapter, policy service,
  and principal resolution.
- The only `@novaflow/crdt` change is surfacing the already-existing `crdt_ops.created` column on
  `StoredOp`/`PgOpLogStore`.
- Restore is non-destructive by construction (it `append`s a new op); the DB triggers (earlier features)
  enforce append-only on `crdt_ops` underneath.
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.
- Deferred (per the commit): workspace/node-level NovaQL `asOf` — nodes are LWW-updated in place and not yet
  routed through the op log.
