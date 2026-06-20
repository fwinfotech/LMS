# Tasks: Rule-Based Notification Engine

**Feature Branch**: `015-notifications`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — feature is built, merged to `main`, and gate-green. Every
task below was performed; all checkboxes are marked complete to reflect the shipped state.

**Input**: Design documents from `/specs/015-notifications/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test. The named safety
invariant guarding this feature is **NOTIFY** — a digest batches a normal event to the digest hour, quiet
hours defer a non-urgent event to the window end, urgent bypasses, and identical inputs yield an identical
decision — proven by `packages/notifications/src/notifications.invariant.test.ts` (constitution Principles
I, IX, X). This package is a pure decision core with no DB and no route, so it ships `invariants` + `unit`
suites and no `integration` project.

**Organization**: Tasks are grouped by user story so each behavior could be implemented and verified
independently. All three stories share the single `decide` function in `rules.ts`; they are separable by
precedence branch (defer / batch / bypass+deliver) and by their distinct helpers and assertions.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files / independent branch, no dependencies)
- **[Story]**: Which user story this task belongs to (US1 defer, US2 digest, US3 urgent/deliver)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffold)

**Purpose**: Stand up the new pure domain package so the decision logic and its suites have a home that
typechecks, lints, builds, and is picked up by the Vitest projects.

- [x] T001 Create the package manifest `packages/notifications/package.json`: name
  `@novaflow/notifications`, `private`, `"type": "module"`, ESM `exports`/`main`/`types` pointing at
  `dist`, scripts `typecheck` (`tsc --noEmit`), `lint` (`eslint src`), `build` (`tsup`), and a
  `@novaflow/shared-kernel` (`workspace:*`) dependency for monorepo consistency.
- [x] T002 [P] Add `packages/notifications/tsconfig.json` extending `../../tsconfig.base.json` and
  including `src` (strict TS inherited from the base config).
- [x] T003 [P] Add `packages/notifications/tsup.config.ts`: ESM `format`, `dts: true`, `clean: true`,
  `sourcemap: true`, `target: 'node20'`, entry `src/index.ts`.

**Checkpoint**: Package scaffold builds and is discovered by Turborepo + the Vitest projects.

---

## Phase 2: Foundational (Domain Types & UTC Helpers)

**Purpose**: Define the data shapes every story consumes and the three UTC time helpers the decision
branches depend on. No decision branch can be written until the types and helpers exist.

**⚠️ CRITICAL**: `decide` cannot route until the `NotificationEvent` / `UserRules` / `QuietHours` /
`Decision` types and the `isWithinQuietHours` / `nextOccurrenceOfHour` / `quietHoursEnd` helpers are in
place — these are shared foundation for US1, US2, and US3.

- [x] T004 Define the domain types in `packages/notifications/src/rules.ts`: `Channel`
  (`in_app | email | push`), `Importance` (`low | normal | high | urgent`), `NotificationEvent`
  (`id`, `importance`, `channel`, `at`), `QuietHours` (`startHour`, `endHour`), `UserRules`
  (`digest?`, `quietHours?`, `urgentBypass?`), and `Decision` (`action`, `channel`, `at`, `reasons[]`).
  (Key Entities; Principle X strict typing.)
- [x] T005 Implement `isWithinQuietHours(date, q)` in `packages/notifications/src/rules.ts`: classify by
  UTC hour; `start === end` → `false` (degenerate); `start < end` → same-day window `[start, end)`;
  `start > end` → wrap-around window covering `>= start || < end`; end hour exclusive in both cases.
  (FR-006, US1-2/US1-3.)
- [x] T006 [P] Implement `nextOccurrenceOfHour(from, hour)` in `packages/notifications/src/rules.ts`:
  build the UTC `hour:00:00.000` for `from`'s date; return it if strictly after `from`, else the next
  day's. (FR-008, US2-3.)
- [x] T007 [P] Implement `quietHoursEnd(from, q)` in `packages/notifications/src/rules.ts`: build the UTC
  `q.endHour:00:00.000` for `from`'s date; return it if at or after `from`, else the next day's. (FR-009,
  US1-4.)

**Checkpoint**: Types and UTC helpers exist, are UTC-only, and typecheck. The decision branches can be
written.

---

## Phase 3: User Story 1 - Defer non-urgent events past quiet hours (Priority: P1) 🎯 MVP

**Goal**: A non-urgent event whose UTC time falls inside a configured quiet window is deferred to the next
end-of-window instant, with a recorded reason — not delivered immediately.

**Independent Test**: A `high` push event at `23:00Z` with `{ quietHours: { startHour: 22, endHour: 7 } }`
→ `{ action: 'defer', at: '2026-06-16T07:00:00.000Z' }` with a quiet-hours reason.

### Tests for User Story 1 ⚠️

- [x] T008 [P] [US1] **NAMED SAFETY INVARIANT (NOTIFY, defer arm)** — in
  `packages/notifications/src/notifications.invariant.test.ts`, assert a `high` (non-urgent) push event at
  `2026-06-15T23:00:00Z` under `{ quietHours: { startHour: 22, endHour: 7 } }` defers to
  `2026-06-16T07:00:00.000Z`. (FR-005, SC-003.)
- [x] T009 [P] [US1] Add `isWithinQuietHours` unit coverage in
  `packages/notifications/src/rules.unit.test.ts` for the `{22,7}` window: `23:00Z` inside (`true`),
  `12:00Z` outside (`false`), and `07:00Z` exactly NOT inside (end exclusive, `false`). (FR-006, SC-006.)

### Implementation for User Story 1

- [x] T010 [US1] In `decide` (`packages/notifications/src/rules.ts`), add the quiet-hours branch: when
  `rules.quietHours` is set, the event's time is within it, and importance is not `urgent`, return
  `{ action: 'defer', channel, at: quietHoursEnd(t, quietHours).toISOString(), reasons }` with a
  "quiet hours: deferred to window end" reason. Place it after the urgent fast-path and before the digest
  branch (precedence). (FR-005, FR-011, FR-013.)

**Checkpoint**: Non-urgent events inside quiet hours defer to the exact window end — the core "don't
interrupt me at the wrong time" MVP.

---

## Phase 4: User Story 2 - Batch low/normal events into a digest (Priority: P1)

**Goal**: A `low`/`normal` event outside quiet hours with a digest configured is batched to the next
occurrence of the digest hour, with a recorded reason.

**Independent Test**: A `normal` email event at `07:00Z` with `{ digest: { atHour: 9 } }` →
`{ action: 'batch', at: '2026-06-15T09:00:00.000Z' }`; the same at `10:00Z` → tomorrow's `09:00`.

### Tests for User Story 2 ⚠️

- [x] T011 [P] [US2] **NAMED SAFETY INVARIANT (NOTIFY, batch arm)** — in
  `packages/notifications/src/notifications.invariant.test.ts`, assert a `normal` email event at
  `2026-06-15T07:00:00Z` under `{ digest: { atHour: 9 } }` batches to `2026-06-15T09:00:00.000Z` with a
  non-empty `reasons`. (FR-007, SC-005.)
- [x] T012 [P] [US2] Add `nextOccurrenceOfHour` unit coverage in
  `packages/notifications/src/rules.unit.test.ts`: `06:00 → hour 9` yields today `09:00:00.000Z`;
  `10:00 → hour 9` yields tomorrow `09:00:00.000Z`. (FR-008, SC-005.)

### Implementation for User Story 2

- [x] T013 [US2] In `decide` (`packages/notifications/src/rules.ts`), add the digest branch: when
  `rules.digest` is set and importance is `low` or `normal`, return
  `{ action: 'batch', channel, at: nextOccurrenceOfHour(t, atHour).toISOString(), reasons }` with a
  "digest: batched to Nh" reason. `high`/`urgent` are excluded (fall through). Place it after the
  quiet-hours branch (precedence). (FR-007, FR-011, FR-013.)

**Checkpoint**: Routine low/normal activity is batched to a predictable digest hour instead of a ping per
event. US1 + US2 deliver the §9.2 "don't interrupt, don't drown me" core.

---

## Phase 5: User Story 3 - Urgent bypass and immediate delivery (Priority: P1)

**Goal**: Urgent events bypass quiet hours and the digest and deliver at `now`; any event matching no
holding rule delivers immediately at its own time. Every path records a reason and the function is
deterministic.

**Independent Test**: An `urgent` push event inside a quiet window with `now = 23:00:05Z` →
`{ action: 'deliver', at: '2026-06-15T23:00:05.000Z' }` with a `bypass` reason; a no-rule event delivers
at its own `at`.

### Tests for User Story 3 ⚠️

- [x] T014 [P] [US3] **NAMED SAFETY INVARIANT (NOTIFY, bypass arm)** — in
  `packages/notifications/src/notifications.invariant.test.ts`, assert an `urgent` push event at
  `2026-06-15T23:00:00Z` under `{ quietHours: { startHour: 22, endHour: 7 } }` with
  `now = 2026-06-15T23:00:05Z` delivers `{ action: 'deliver', at: '2026-06-15T23:00:05.000Z' }` and that
  some `reasons` entry includes `bypass`. (FR-004, SC-004.)
- [x] T015 [P] [US3] **NAMED SAFETY INVARIANT (NOTIFY, determinism)** — in
  `packages/notifications/src/notifications.invariant.test.ts`, call `decide` twice with identical
  `event`/`rules`/`now` (a `low` in_app event with digest + quiet hours + `urgentBypass`) and assert the
  two `Decision` objects are deeply equal (`toEqual`). (FR-002, SC-002.)

### Implementation for User Story 3

- [x] T016 [US3] In `decide` (`packages/notifications/src/rules.ts`), add the urgent fast-path FIRST: when
  `importance === 'urgent'` and `rules.urgentBypass !== false`, return
  `{ action: 'deliver', channel, at: now.toISOString(), reasons: ['urgent: bypass'] }`. (FR-004, FR-013.)
- [x] T017 [US3] In `decide`, add the default immediate-delivery branch LAST: when no holding rule
  applies, return `{ action: 'deliver', channel, at: t.toISOString(), reasons: ['delivered immediately'] }`
  (event's own time). (FR-010, FR-013.)

**Checkpoint**: Urgent always reaches the user immediately (bypass recorded), the default is immediate
delivery, and identical inputs are provably deterministic — the property that makes quiet hours and
digests safe to enable.

---

## Phase 6: Public Surface & Gate

**Purpose**: Export the package's public API and verify the whole feature is gate-green.

- [x] T018 Re-export the decision surface from `packages/notifications/src/index.ts`
  (`export * from './rules'`) so callers import `decide` and the types/helpers from the package root.
- [x] T019 Run the full gate green: `pnpm turbo run typecheck lint build` plus the Vitest `unit` and
  `invariants` projects, confirming the **NOTIFY** invariant suite and the `rules.unit` suite pass and the
  package builds (ESM + dts via tsup).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — scaffold first.
- **Foundational (Phase 2)**: Depends on Setup. The types (T004) and helpers (T005–T007) BLOCK every
  decision branch.
- **US1 / US2 / US3 (Phases 3–5)**: All depend on Foundational. They share the single `decide` function,
  so their implementation tasks (T010, T013, T016, T017) edit the same file `rules.ts` and were
  serialized in precedence order — urgent fast-path (T016) first, then defer (T010), then batch (T013),
  then default deliver (T017). Their tests live in two shared files
  (`notifications.invariant.test.ts`, `rules.unit.test.ts`) and were added together.
- **Public Surface & Gate (Phase 6)**: After all branches exist.

### Within Each User Story

- Invariant/unit tests were written to assert the target behavior and pass against the implemented branch.
- Helper before the branch that uses it (T005/T007 before T010; T006 before T013).
- Each precedence branch is independently assertable via its own invariant arm.

### Parallel Opportunities

- **Setup**: T002 and T003 (`tsconfig.json`, `tsup.config.ts`) are independent — parallel.
- **Foundational**: T006 (`nextOccurrenceOfHour`) and T007 (`quietHoursEnd`) are independent helper
  functions — parallel after T004.
- **Tests**: the invariant arms (T008, T011, T014, T015) target distinct behaviors and the unit cases
  (T009, T012) target distinct helpers — authored in parallel within their shared files.
- **Cross-story**: the decision branches share `rules.ts`, so their *implementation* edits were serialized
  by precedence; only the tests and helpers parallelize.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational → Phase 3 US1.
2. VALIDATE: a non-urgent event inside quiet hours defers to the exact window end, with a reason.
3. The "don't interrupt me at the wrong time" core is shippable.

### Incremental Delivery

1. Setup + Foundational → types and UTC helpers ready.
2. US1 → defer past quiet hours (MVP).
3. US2 → batch low/normal into a digest.
4. US3 → urgent bypass + immediate-delivery default + determinism.
5. Export surface + gate green.

### Named Safety Invariant

**NOTIFY** — a digest batches a normal event to the digest hour; quiet hours defer a non-urgent event to
the window end; urgent bypasses; and identical inputs yield an identical decision — proven by
`packages/notifications/src/notifications.invariant.test.ts` (constitution Principles I, IX, X).

---

## Notes

- [P] = different files / independent branch, no dependencies. [Story] maps each task to its behavior arm.
- This feature creates ONE new package (`packages/notifications`), NO migration, NO route, NO client
  wiring, and NO persistence — it is the pure decision core only.
- `decide` is pure and deterministic: `now` is injected, never read from an ambient clock; all time math
  is UTC. This is the bedrock of the NOTIFY determinism arm.
- `@novaflow/shared-kernel` is declared in `package.json` for monorepo consistency but is not imported by
  `src/`; the implementation depends only on the standard `Date`.
- There is no `integration` Vitest project for this package (no DB, no route, no I/O to integrate); the
  `unit` and `invariants` projects fully cover it.
