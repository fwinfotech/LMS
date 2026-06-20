# Tasks: Conflict Cards for Unresolvable Scalar Merges

**Feature Branch**: `010-offline-conflict`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/010-offline-conflict/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED and SHIPPED. The constitution mandates at least one named safety-invariant test. This
feature's named invariant is **CONFLICT-CARDS** (one card per forced conflict; nothing silently dropped;
resolution audited and idempotent), proven by `packages/conflicts/src/conflict-cards.invariant.test.ts`
(constitution Principles IV & V), plus a unit test for `distinctValuesRule`.

**Organization**: Tasks are grouped by user story so each story can be implemented and verified
independently. US1 (surface a conflict instead of silently merging) is the foundation; US2 (inbox + audited,
idempotent resolution) layers on top. Because this feature is BUILT and MERGED (commit `74aa2bc`), every task
is marked complete.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffold)

**Purpose**: Stand up the new `@novaflow/conflicts` domain package and wire it into the workspace before
adding any logic. No app, route, or migration is part of this feature.

- [x] T001 Create `packages/conflicts/package.json` for `@novaflow/conflicts` (private, ESM, `exports`/`main`/
  `types` pointing at `dist`), with `dependencies` `@novaflow/crdt` and `@novaflow/shared-kernel`
  (`workspace:*`) and scripts `typecheck` (`tsc --noEmit`), `lint` (`eslint src`), `build` (`tsup`).
- [x] T002 [P] Add `packages/conflicts/tsconfig.json` extending `../../tsconfig.base.json` with
  `include: ["src"]` (strict TS inherited from the base config).
- [x] T003 [P] Add `packages/conflicts/tsup.config.ts` (entry `src/index.ts`, `format: ['esm']`, `dts`,
  `clean`, `sourcemap`, `target: 'node20'`).
- [x] T004 Register the package in the workspace and refresh `pnpm-lock.yaml` so `@novaflow/conflicts`
  resolves against the `@novaflow/crdt` and `@novaflow/shared-kernel` workspace packages.

**Checkpoint**: The empty package builds and resolves its two workspace dependencies.

---

## Phase 2: Foundational (Domain Types & Default Rule)

**Purpose**: Define the conflict data model and the pluggable rule that BOTH user stories depend on. No
`detect`/`resolve` behavior begins until these types exist.

**⚠️ CRITICAL**: The card/candidate/resolution types and the `ConflictRule` contract are shared foundation
for US1 (open a card) and US2 (resolve a card).

- [x] T005 [US1] Create `packages/conflicts/src/conflict.ts`: define `AttributedWrite<T>` (extends
  `@novaflow/crdt` `ScalarWrite<T>` with `author`, `device`, `at`), `Candidate<T>` (`value`, `author`,
  `device`, `at`, `clientId`), `Resolution<T>` (`value`, `resolvedBy`, `choice: 'mine'|'theirs'|'merge'`,
  `at`), and `ConflictCard<T>` (`id`, `workspaceId`, `nodeId`, `field`, `candidates`, `owner`,
  `status: 'open'|'resolved'`, `createdAt`, optional `resolution`). (FR-003, Key Entities.)
- [x] T006 [US1] In `packages/conflicts/src/conflict.ts`, define the pluggable `ConflictRule<T>` predicate
  type, the default `distinctValuesRule` (flags when `>1` distinct JSON-serialized values), and the
  `toCandidate` mapper from an `AttributedWrite` to a `Candidate`. (FR-012.)

**Checkpoint**: The conflict model and default rule exist and typecheck — `detect`/`resolve` can be built.

---

## Phase 3: User Story 1 - Surface a conflict instead of silently merging (Priority: P1) 🎯 MVP

**Goal**: Decide per a rule whether competing scalar writes auto-LWW or open exactly one Conflict Card
(deduped per node+field) carrying both values, authors, devices, timestamps and an owner — so no offline
scalar race is silently dropped.

**Independent Test**: Two writes with distinct values for `n1`/`status` through `detect()` with
`distinctValuesRule` yields a `conflict` carrying both values and the owner; two writes with the same value
yields `resolved` with the LWW value and no card; a repeat `detect()` for the same node+field returns the
same card id, not a duplicate.

### Tests for User Story 1 (shipped)

- [x] T007 [P] [US1] **NAMED SAFETY INVARIANT — CONFLICT-CARDS** (part 1): in
  `packages/conflicts/src/conflict-cards.invariant.test.ts`, assert `detect()` opens **exactly one** card for
  a forced conflict (candidates `['done','blocked']`, owner `alice`), that a repeat `detect()` for the same
  node+field returns the **same** card id, and that `inboxFor('alice')` has length 1 (deduped per node+field).
  (FR-003, FR-004, SC-001.)
- [x] T008 [P] [US1] In `packages/conflicts/src/conflict-cards.invariant.test.ts`, assert `detect()`
  **auto-resolves via LWW** (`{ kind: 'resolved', value: 'done' }`) when the rule does not flag a conflict
  (agreeing writes), and that no card lands in the inbox. (FR-002, SC-004.)
- [x] T009 [P] [US1] Add `packages/conflicts/src/conflict.unit.test.ts`: `distinctValuesRule` flags when
  candidates disagree and does **not** flag when they agree or when there is a single candidate. (FR-012.)

### Implementation for User Story 1

- [x] T010 [US1] Create `packages/conflicts/src/conflict-service.ts` with `ConflictServiceDeps`
  (`audit: AuditPort`, optional `clock`, optional `idGen`) and the `DetectResult<T>` union
  (`{ kind: 'resolved'; value }` | `{ kind: 'conflict'; card }`). Wire the in-memory store: a
  `Map<string, ConflictCard>` (`cards`) and a `Map<string, string>` open-by-`nodeId field` index
  (`openByKey`); default `clock` to `systemClock` and `idGen` to `uuidv7`. (FR-013, FR-014, Principle X.)
- [x] T011 [US1] Implement `detect(workspaceId, nodeId, field, writes, owner, rule)` in
  `conflict-service.ts`: map writes to candidates; if the rule does not flag, return
  `{ kind: 'resolved', value: resolveScalar(writes) }` (reuse `@novaflow/crdt`); otherwise return the
  existing open card for that node+field if present (dedup), else create a new card (`id` from `idGen`,
  `createdAt` from the clock, `status: 'open'`), store it, index it, and return `{ kind: 'conflict', card }`.
  (FR-001, FR-002, FR-003, FR-004.)
- [x] T012 [US1] Implement `get(cardId)` in `conflict-service.ts` (card lookup by id) to support reads. (FR-005
  support.)

**Checkpoint**: Forced conflicts surface exactly one card; agreeing writes auto-LWW with no card — the MVP
silent-loss path is closed.

---

## Phase 4: User Story 2 - Unified Inbox + audited, idempotent resolution (Priority: P1)

**Goal**: Expose the per-owner Unified Inbox of open cards and resolve a card with `mine`/`theirs`/`{ merge }`,
recording the outcome, writing exactly one `conflict.resolved` audit event through the injected `AuditPort`,
clearing the card from the dedup index, and rejecting re-resolution and unknown ids.

**Independent Test**: Open a card, confirm `inboxFor(owner)` lists it; `resolve(card,'theirs',owner)` yields
the other party's value, sets `status: 'resolved'`, records exactly one `conflict.resolved` audit event, and
empties the inbox; a second `resolve()` on the same card is rejected with `ConflictError`.

**Reuses**: `@novaflow/shared-kernel` `ConflictError` (re-resolve guard) and `NotFoundError` (unknown id);
the `AuditPort` contract from US1's `conflict-service.ts`.

### Tests for User Story 2 (shipped)

- [x] T013 [P] [US2] **NAMED SAFETY INVARIANT — CONFLICT-CARDS** (part 2): in
  `packages/conflicts/src/conflict-cards.invariant.test.ts`, resolve an open card with `theirs` and assert
  the resolution value is the other author's value (`blocked`), `status` becomes `resolved`, **exactly one**
  audit event is recorded with `action: 'conflict.resolved'`, and `inboxFor('alice')` is empty afterward.
  (FR-006, FR-007, FR-008, FR-011, SC-002, SC-003.)
- [x] T014 [P] [US2] In `packages/conflicts/src/conflict-cards.invariant.test.ts`, assert a second
  `resolve()` on an already-resolved card **rejects with `ConflictError`** (resolution is idempotent / a card
  cannot be re-resolved, and no second audit event is emitted). (FR-009, SC-002.)

### Implementation for User Story 2

- [x] T015 [US2] Define the `AuditPort` outbound port in `packages/conflicts/src/conflict-service.ts`
  (`record({ workspaceId, action, target, payload }): void | Promise<void>`) — the conflicts package records
  resolutions through this port and does not depend on the audit implementation. (Art. V, Principle X.)
- [x] T016 [US2] Implement `inboxFor(owner)` in `conflict-service.ts`: return the cards whose `owner` matches
  and whose `status` is `open` (excluding others' cards and resolved cards) — the Unified Inbox. (FR-005.)
- [x] T017 [US2] Implement `resolve(cardId, choice, resolvedBy)` in `conflict-service.ts`: throw
  `NotFoundError` for an unknown id (FR-010) and `ConflictError` for an already-resolved card (FR-009);
  compute the value for `mine` (resolver-authored candidate, falling back to the first), `theirs`
  (non-resolver candidate, falling back to the last), or `{ merge }` (the supplied value); set
  `status: 'resolved'` and `resolution: { value, resolvedBy, choice, at }`; remove the card from `openByKey`
  (FR-011); and `await audit.record({ action: 'conflict.resolved', target: nodeId, payload: { cardId, field,
  choice, value } })` — exactly one event. (FR-006, FR-007, FR-008.)

**Checkpoint**: A card owner can enumerate open conflicts and resolve each exactly once with a definite value
and an audit trail; resolved cards cannot be re-resolved. US1 + US2 deliver the full Art. IV / Art. V
Conflict-Card requirement.

---

## Phase 5: Public Surface & Gate

**Purpose**: Export the package's public API and verify the gate (including the named invariant) is green.

- [x] T018 Create `packages/conflicts/src/index.ts` exporting the public surface: the types
  (`AttributedWrite`, `Candidate`, `ConflictCard`, `ConflictRule`, `Resolution`), `distinctValuesRule`,
  `toCandidate`, the `AuditPort`, `ConflictService`, `ConflictServiceDeps`, and `DetectResult`.
- [x] T019 Run the gate: `pnpm turbo run typecheck lint build` plus the Vitest `unit` + `invariants`
  projects, confirming the **CONFLICT-CARDS** invariant and the `distinctValuesRule` unit test pass with the
  whole workspace green (147 tests across 44 files at the time of merge).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — scaffolds the package.
- **Foundational (Phase 2)**: Depends on Setup. The conflict types + `ConflictRule` BLOCK all behavior.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational. `detect` needs the types and `resolveScalar`.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational and on US1's `ConflictService` shell + `AuditPort`
  (resolve operates on cards opened by `detect`).
- **Public Surface & Gate (Phase 5)**: Depends on all behavior being complete.

### Within Each User Story

- The conflict types (T005) precede the default rule (T006), which precedes `detect` (T010–T012).
- Tests (T007–T009, T013–T014) and implementation co-evolve; the named invariant (T007/T008/T013/T014) is the
  trust spine and must pass for the gate.
- `inboxFor`/`AuditPort` (T015–T016) precede `resolve` (T017), which consumes both.

### Parallel Opportunities

- **Setup**: T002 and T003 touch different files — parallelizable; T001/T004 gate them.
- **US1 tests**: T007, T008 (same invariant file — serialize against each other) and T009 (unit file) can be
  written alongside each other where files differ.
- **US2 tests**: T013, T014 share the invariant file — serialize against each other.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. STOP and VALIDATE: forced conflicts open exactly one deduped card; agreeing writes auto-LWW with no card.
3. The silent-data-loss path is closed for the flagged field class.

### Incremental Delivery

1. Setup + Foundational → types + rule ready.
2. US1 → exactly-one-card detection + auto-LWW (MVP).
3. US2 → Unified Inbox + audited, idempotent resolution.
4. Export the surface; run the gate.

### Named Safety Invariant

**CONFLICT-CARDS** — a forced conflict yields exactly one card (deduped per node+field); nothing is silently
dropped; resolution records exactly one audit event, clears the card, and cannot be re-resolved. Proven by
`packages/conflicts/src/conflict-cards.invariant.test.ts` (constitution Principles IV & V).

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its user story for traceability.
- This feature creates ONE new package (`@novaflow/conflicts`), NO migration, NO route, and NO UI.
- The store is **in-memory** for v1 (single instance); a durable DB-backed inbox + node activity-log wiring
  is a documented follow-up (commit note; constitution "durable conflict inboxes" requirement).
- The `AuditPort` is an injected port; binding it to the append-only `@novaflow/audit` log (019-audit) is the
  consumer's integration, out of scope for this engine slice.
- As-built: every task is marked complete because the feature is merged on `main` (commit `74aa2bc`).
