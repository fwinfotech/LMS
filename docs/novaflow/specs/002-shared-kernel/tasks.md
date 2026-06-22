# Tasks: Shared Kernel — Pure Building Blocks Every Layer Inherits

**Feature Branch**: `002-shared-kernel`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is BUILT and merged; every task below was performed
and is checked complete.

**Input**: Design documents from `/specs/002-shared-kernel/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is
**CONVERGENCE — `resolveLww` is order-independent** across all 24 permutations of a write set
(`packages/shared-kernel/src/lww.invariant.test.ts`; constitution Principle IV). This package does no I/O, so
there are no DB-backed integration tests.

**Organization**: Tasks are grouped by user story so each primitive can be implemented and tested
independently. US1 (ids), US2 (errors), and US3 (Lamport/LWW convergence) are the P1 primitives the rest of
the monorepo depends on most; US4 (envelope + Result) and US5 (clock) are P2 plumbing/testability primitives.
All five compose into the single barrel.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the pure, dependency-free `@novaflow/shared-kernel` package so the six primitive modules
have a home that typechecks, lints, and builds. No new runtime dependency is introduced.

- [x] T001 Create `packages/shared-kernel/package.json`: name `@novaflow/shared-kernel`, `private`, ESM
  (`"type": "module"`), `exports`/`main`/`types` pointing at `./dist`, scripts `typecheck` (`tsc --noEmit`),
  `lint` (`eslint src`), `build` (`tsup`), and **no runtime `dependencies`** (Principle X leaf, FR-015).
- [x] T002 [P] Add `packages/shared-kernel/tsconfig.json` extending `../../tsconfig.base.json` with
  `include: ["src"]` (strict TypeScript inherited from the base config).
- [x] T003 [P] Add `packages/shared-kernel/tsup.config.ts`: entry `src/index.ts`, ESM format, `dts: true`,
  `clean`, `sourcemap`, target `node20` (build → ESM + type declarations).
- [x] T004 Register the package in the workspace and confirm the `link:` resolution lands in `pnpm-lock.yaml`
  so downstream packages can depend on `@novaflow/shared-kernel`.

**Checkpoint**: Empty package scaffolds, typechecks, lints, and builds; the workspace link resolves.

---

## Phase 2: User Story 1 - Deterministic, time-sortable identifiers (Priority: P1)

**Goal**: A single UUIDv7 id shape every layer mints and validates — time-sortable for index locality, with
injectable time/randomness for deterministic tests.

**Independent Test**: `uuidv7({ now, random })` produces an `isUuid`-passing v7 (version `7`, variant
`8`–`b`); 5000 unseeded ids are distinct; ids at increasing timestamps sort in mint order; `isUuid` rejects
non-uuids.

### Tests for User Story 1 (written alongside implementation)

- [x] T005 [US1] Add `packages/shared-kernel/src/id.unit.test.ts`: well-formed v7 (version + variant
  nibbles, FR-001), 5000-generation uniqueness (FR-002), time-sortable prefix across increasing `now`
  (FR-003), and `isUuid` rejecting `'nope'`/`42`/`undefined` (FR-004).

### Implementation for User Story 1

- [x] T006 [US1] Implement `packages/shared-kernel/src/id.ts`: `UuidV7Options { now?, random? }`, a
  `randomHex(rand, len)` helper, `uuidv7(opts?)` building the 48-bit ms prefix + version-`7` nibble + variant
  nibble (`8`–`b`) + random tail, and `isUuid(value)` type-guard backed by the canonical `UUID_RE`. (FR-001–
  FR-004; PRD §5.1.)

**Checkpoint**: `uuidv7`/`isUuid` are correct, deterministic under injection, and time-sortable.

---

## Phase 3: User Story 2 - One typed error taxonomy mapping to HTTP (Priority: P1)

**Goal**: A single `DomainError` taxonomy with a fixed `code`→`httpStatus` map and precise parser positions,
so the API boundary never invents a status or 500s on bad input.

**Independent Test**: Each concrete error exposes the documented `code`/`httpStatus`; `name` equals the
constructor name; `ParseError` carries `line`/`column` in `details`; `isDomainError` is true for domain errors
and false for a plain `Error`.

### Tests for User Story 2 (written alongside implementation)

- [x] T007 [US2] Add `packages/shared-kernel/src/errors.unit.test.ts`: the `code`+`httpStatus` map per
  subclass (`VALIDATION_FAILED`/422 … `RATE_LIMITED`/429, FR-006), `name`=constructor-name (FR-005),
  `ParseError('unexpected token', 3, 12)` → `line`/`column`/`details`/422 (FR-007), and `isDomainError` false
  for `new Error('plain')` (FR-008).

### Implementation for User Story 2

- [x] T008 [US2] Implement `packages/shared-kernel/src/errors.ts`: the `ErrorCode` union; abstract
  `DomainError` (readonly `code`/`httpStatus`, optional `details`, `name` = `new.target.name`); the ten
  concrete subclasses with their fixed status map (422/401/403/403/404/409/409/429/429/422); `ParseError`
  carrying `line`/`column` and writing them to `details`; and the `isDomainError` type-guard. (FR-005–FR-008;
  Art. IX.)

**Checkpoint**: The error taxonomy is complete; presentation can map any `DomainError` to a precise status.

---

## Phase 4: User Story 3 - Order-independent LWW resolution for CRDT scalars (Priority: P1) 🎯 NAMED INVARIANT

**Goal**: The pure, order-independent last-write-wins convergence primitive the `@novaflow/crdt` scalar
registers build on — a Lamport clock, a total-order comparator, and a `resolveLww` fold.

**Independent Test**: `resolveLww` returns the identical winner across all 24 permutations of a tie-broken
write set and `undefined` for an empty set; `LamportClock.tick` is monotonic; `observe` advances past a higher
remote; `compareLamport` orders by lamport then clientId.

### Tests for User Story 3 (the named safety invariant)

- [x] T009 [P] [US3] **NAMED SAFETY INVARIANT** — "CONVERGENCE: LWW resolution is order-independent": add
  `packages/shared-kernel/src/lww.invariant.test.ts` that builds a fixed 4-write set with a Lamport tie broken
  by `clientId`, enumerates all 24 arrival permutations, and asserts `resolveLww` returns the identical winner
  (`'in_progress'`) for every one, plus `resolveLww([])` is `undefined`. (FR-013, SC-001; Principle IV.)
- [x] T010 [P] [US3] Add `packages/shared-kernel/src/lamport.unit.test.ts`: `LamportClock.tick` increments
  monotonically (`1`,`2`), `observe(10)` then `tick` yields `11`, and `compareLamport` orders by `lamport`
  then `clientId` (and returns `0` on equality). (FR-011, FR-012.)

### Implementation for User Story 3

- [x] T011 [US3] Implement `packages/shared-kernel/src/lamport.ts`: `LamportTimestamp { lamport, clientId }`;
  `LamportClock(clientId, start?)` with `tick()`/`observe(remote)` (`Math.max`)/`value`; `compareLamport(a,b)`
  (higher lamport wins, ties by clientId, `0` on equality); `LwwWrite<T>`; and `resolveLww(writes)` — a single
  linear fold keeping the `compareLamport`-greatest write's value, `undefined` for empty. (FR-011–FR-013; PRD
  §5.3, Art. IV.)

**Checkpoint**: Scalar convergence is proven order-independent (24/24) — the property `@novaflow/crdt`/`006`
builds on.

---

## Phase 5: User Story 4 - Uniform response envelope and `Result` type (Priority: P2)

**Goal**: The `{ data, meta }` / `{ error, meta }` envelope builders and a `Result<T,E>` discriminated union
for boundary plumbing.

**Independent Test**: `envelope(x)` → `{ data: x, meta: {} }`; `errorEnvelope(code, message)` →
`{ error: { code, message }, meta: {} }` (with `details` included only when supplied); `Ok`/`Err` round-trip
through `isOk`/`isErr`/`unwrap`; `map` transforms an `Ok` and passes an `Err` through.

### Tests for User Story 4 (written alongside implementation)

- [x] T012 [P] [US4] Add `packages/shared-kernel/src/result.unit.test.ts`: `Ok(3)` is `isOk` and `unwrap`s to
  `3`; `Err(new Error('boom'))` is `isErr` and `unwrap` throws `'boom'`; `map` transforms an `Ok` value and
  passes an `Err` through unchanged. (FR-009.)

### Implementation for User Story 4

- [x] T013 [P] [US4] Implement `packages/shared-kernel/src/result.ts`: `Result<T, E = Error>` union; `Ok`/
  `Err` constructors; `isOk`/`isErr` guards; `unwrap` (value or throw); `map`. (FR-009.)
- [x] T014 [P] [US4] Implement `packages/shared-kernel/src/envelope.ts`: `Meta`, `DataEnvelope<T>`,
  `ErrorBody`, `ErrorEnvelope` types; `envelope(data, meta = {})` returning `{ data, meta }`; and
  `errorEnvelope(code, message, details?, meta = {})` returning `{ error: { code, message[, details] }, meta }`
  with `details` omitted when not supplied. (FR-014; Art. IX.)

**Checkpoint**: The uniform API response shape and the `Result` boundary type are available.

---

## Phase 6: User Story 5 - Injectable clock for deterministic time (Priority: P2)

**Goal**: A `Clock` port so domain/application code never reads the wall clock directly, with a real and a
frozen adapter.

**Independent Test**: `fixedClock(at).now()` returns `at` on every call; `systemClock.now()` returns a real
`Date`; `fixedClock` accepts a `Date`/ISO string/epoch-ms equivalently.

### Implementation for User Story 5

- [x] T015 [US5] Implement `packages/shared-kernel/src/clock.ts`: the `Clock` interface (`now(): Date`),
  `systemClock` (reads `new Date()`), and `fixedClock(at)` that normalizes `Date`/string/number to a fixed
  instant and returns it on every `now()`. (FR-010.) *(Exercised via consuming packages' tests rather than a
  colocated unit suite; the port surface is trivial and type-checked.)*

**Checkpoint**: Time is injectable; consuming layers can freeze it under test.

---

## Phase 7: Public Surface & Gate

**Purpose**: Expose the package's single public surface and confirm the whole kernel passes the quality gate,
including the named convergence invariant.

- [x] T016 Create `packages/shared-kernel/src/index.ts`: explicit named re-exports of the clock, envelope,
  errors, id, lamport, and result modules — the package's entire public surface (FR-015).
- [x] T017 Run the full gate for the package and the workspace: `pnpm turbo run typecheck lint build` plus the
  Vitest `unit` + `invariants` projects, confirming the four unit suites and the named convergence invariant
  (24 permutations) are green (SC-001, SC-002, SC-003, SC-004, SC-006).

**Checkpoint**: `@novaflow/shared-kernel` is built, gate-green, and ready for every downstream package to
import.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. Scaffolding blocks all module work.
- **US1 / US2 / US3 / US4 / US5 (Phases 2–6)**: Each depends only on Setup. The six primitive modules touch
  different files and are mutually independent — they can be implemented in any order or in parallel.
- **Public Surface & Gate (Phase 7)**: Depends on all modules existing (the barrel re-exports them all).

### User Story Dependencies

- **US1 (ids)**, **US2 (errors)**, **US3 (Lamport/LWW)**, **US4 (envelope/Result)**, **US5 (clock)** are each
  standalone after Setup; none depends on another. They converge only at the `index.ts` barrel (T016).

### Within Each User Story

- The test and the implementation for each module live in the same module pair and were developed together;
  the named convergence invariant (T009) is the gating test for US3.

### Parallel Opportunities

- **Setup**: T002 and T003 (tsconfig, tsup config) run in parallel ([P]).
- **Across stories**: US1–US5 each touch a distinct `*.ts` + `*.test.ts` pair — all five can be staffed fully
  in parallel ([P]). Within US3, T009 (invariant) and T010 (lamport unit) are different files and run in
  parallel; within US4, T012/T013 (result) and T014 (envelope) are different files and run in parallel.
- **Serialization**: only T016 (the barrel) and T017 (the gate) must follow every module.

---

## Implementation Strategy

### Foundation First (the leaf of the dependency graph)

1. Phase 1 Setup → the package scaffolds and builds empty.
2. Implement the six primitive modules (US1–US5) with their colocated tests — in parallel, any order.
3. Barrel them in `index.ts`; run the full gate green.
4. Ship — every downstream NovaFlow package (graph-core, crdt, permissions, conflicts, audit, scheduling,
   forecasting, notifications, novaql, temporal, workflow-engine) and the sync-server now import the shared
   vocabulary.

### Named Safety Invariant

**CONVERGENCE — `resolveLww` is order-independent** — proven by
`packages/shared-kernel/src/lww.invariant.test.ts` (T009): a 4-write set with a Lamport tiebreak resolves to
the identical winner across all 24 arrival permutations, and `resolveLww([])` is `undefined`. This is the
scalar CRDT convergence property `@novaflow/crdt`/`006` builds on. (Constitution Principle IV.)

---

## Notes

- [P] = different files, no dependencies. [Story] maps each task to its primitive for traceability.
- This feature creates ONE new package with ZERO runtime dependencies, NO infrastructure, NO database, NO HTTP,
  and NO migration — the pure-domain leaf of the monorepo (Principle X).
- The hand-rolled `uuidv7` (no external uuid library) keeps time/randomness injectable for deterministic tests
  and the dependency count at zero (spec Assumptions), not a constitutional deviation.
- The constitution's server-seq tiebreak for the LWW register is applied downstream in `@novaflow/crdt`; this
  package owns only the pure `lamport`-then-`clientId` resolution.
- All checkboxes are marked `[x]` because this is an as-built backfill of an already-merged feature.
