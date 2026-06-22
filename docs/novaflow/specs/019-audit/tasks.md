# Tasks: Append-Only Hash-Chained Audit Log

**Feature Branch**: `019-audit`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20) — every task below was completed and merged in commit
`63db05d` (`019-audit: append-only hash-chained audit log (Art. V, PRD §11)`). All checkboxes are marked
complete to reflect the shipped state.

**Input**: Design documents from `/specs/019-audit/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED. The constitution mandates at least one named safety-invariant test plus unit coverage
(Vitest projects `unit` / `invariants`). The named safety invariant guarding this feature is **AUDIT-CHAIN**
— the per-workspace audit log is a tamper-evident, linear hash chain (constitution Principle V; PRD §11),
proven by `packages/audit/src/audit-chain.invariant.test.ts`. DB-backed tests skip cleanly when
`TEST_DATABASE_URL` is unset (`describe.skipIf(!hasTestDb)`).

**Organization**: Tasks are grouped by user story so each story can be implemented and tested
independently. US1 (append a tamper-evident entry) is the foundational write; US2 (verify the chain and
locate tampering) is the read/verify side. Both are P1 and co-equal — the chain and its verifier ship
together.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Package Scaffolding)

**Purpose**: Stand up the new `@novaflow/audit` leaf package and confirm it builds in the monorepo. No
migration is introduced — the `audit_log` table and its append-only triggers already exist in
`packages/database` (migrations `0001_init` / `0002_append_only`).

- [x] T001 Create the `packages/audit` package scaffold: `packages/audit/package.json`
  (`@novaflow/audit`, `type: module`, esm exports, dependencies `@novaflow/database` and
  `@novaflow/shared-kernel`, scripts `typecheck`/`lint`/`build`), `packages/audit/tsconfig.json`
  (extends `../../tsconfig.base.json`, `types: ["node"]`, `include: ["src"]`), and
  `packages/audit/tsup.config.ts` (entry `src/index.ts`, esm, `dts`, `clean`, `sourcemap`, `target: node20`).
- [x] T002 [P] Confirm the reuse surfaces exist and read their signatures (no edits): the `Pool` /
  `PoolClient` port in `packages/database/src/pool.ts`, the `audit_log` table + append-only trigger in
  `packages/database/src/migrations.ts`, the testing harness (`createTestPool`, `applyMigrations`,
  `resetDatabase`, `hasTestDb`) exported from `@novaflow/database/testing`, and the `Clock` / `systemClock`
  / `fixedClock` exports in `packages/shared-kernel/src/clock.ts`.

---

## Phase 2: Foundational (Pure Chain Hash)

**Purpose**: Build the deterministic hash that BOTH the append (US1) and the verifier (US2) depend on. No
service or DB work begins until the canonical hash is defined and proven.

**⚠️ CRITICAL**: `append` cannot chain and `verify` cannot recompute without an agreed, frozen
`computeHash`. This is the shared foundation of both stories.

- [x] T003 Implement the pure `computeHash(prevHash, entry)` in
  `packages/audit/src/audit-service.ts`: `sha256` (Node `node:crypto` `createHash`) over a canonical JSON
  array `[prevHash ?? '', workspaceId, actorId ?? '', action, target ?? '', payload ?? {}, created]`,
  returning a hex digest. Coalesce optionals so a logically-identical entry hashes stably. (FR-003, FR-004,
  FR-010; Principle V.)
- [x] T004 [P] Add the `computeHash` unit test in `packages/audit/src/hash.unit.test.ts`: it is
  deterministic for identical inputs, and changes when the previous hash or any chained field (e.g.
  `action`) changes. (FR-004, SC-005.)

**Checkpoint**: The canonical chain hash is defined, deterministic, and field-sensitive. The service can
now chain on it.

---

## Phase 3: User Story 1 - Append a tamper-evident audit entry (Priority: P1) 🎯 MVP

**Goal**: `AuditService.append(input)` writes a hash-linked, append-only audit entry for a workspace and
returns the persisted record, staying linear under concurrency and deterministic under an injected clock.

**Independent Test**: Append two entries to one workspace; assert the first's `prevHash` is null and the
second's `prevHash` equals the first's `hash`; assert 12 concurrent appends yield exactly 12 entries with
strictly increasing `seq` and an unbroken chain.

### Implementation for User Story 1

- [x] T005 [US1] Define the typed boundary in `packages/audit/src/audit-service.ts`: `AuditInput`
  (`workspaceId`, `action` required; optional `actorId`, `target`, `payload`, `ip`), `AuditRecord`
  (camelCased read shape with `seq`, `prevHash`, `hash`, ISO `created`), the internal `AuditRow` (snake_case
  DB shape), and the `toRecord` mapper (incl. `iso()` timestamp normalization). (FR-001, FR-010,
  Principle X.)
- [x] T006 [US1] Implement `AuditService` constructor in `packages/audit/src/audit-service.ts` taking a
  `Pool` and an injectable `Clock` defaulting to `systemClock`, so `created` comes from the clock — making
  appends deterministic under `fixedClock` in tests. (FR-011, Principle X.)
- [x] T007 [US1] Implement `AuditService.append(input)` in `packages/audit/src/audit-service.ts`:
  `client = pool.connect()` → `BEGIN` → `pg_advisory_xact_lock(hashtext($workspaceId))` to serialize
  per-workspace writers (FR-005) → `SELECT hash ... WHERE workspace_id=$1 ORDER BY seq DESC LIMIT 1` for the
  prev hash (null at head, FR-002) → `computeHash(prevHash, entry)` with clock `created` → INSERT into
  `audit_log` RETURNING the row → `COMMIT` → `toRecord`. On error, `ROLLBACK`; always `client.release()` in
  `finally`. (FR-001, FR-002, FR-005, FR-012; Principle V.)
- [x] T008 [US1] Implement `AuditService.list(workspaceId)` in `packages/audit/src/audit-service.ts`:
  `SELECT ... WHERE workspace_id=$1 ORDER BY seq ASC`, mapped through `toRecord`. Workspace-scoped so it
  underpins both the chain read and `verify`. (FR-008, FR-009; Principle II.)
- [x] T009 [US1] Export the public surface from `packages/audit/src/index.ts`: `AuditService`,
  `computeHash`, and the `AuditInput` / `AuditRecord` types. (FR-013, Principle X.)

**Checkpoint**: Appends are linked, append-only, linear under concurrency, and clock-deterministic — entries
can now be written and listed.

---

## Phase 4: User Story 2 - Verify a workspace's chain and locate tampering (Priority: P1)

**Goal**: `AuditService.verify(workspaceId)` recomputes the workspace's chain and reports the first broken
link, catching a forged INSERT that the append-only triggers (UPDATE/DELETE-only) cannot block.

**Independent Test**: Append two legitimate entries, forge a third by inserting a raw `audit_log` row with a
bogus `prev_hash`/`hash`, call `verify`, and assert `{ ok: false }` with a numeric `brokenAt`.

**Reuses**: `AuditService.list` (US1) for the ordered read; `computeHash` (Foundational) for recomputation.

### Implementation for User Story 2

- [x] T010 [US2] Implement `AuditService.verify(workspaceId)` in `packages/audit/src/audit-service.ts`:
  `list` the workspace in `seq` order, walk it with a running `prevHash`, recompute each entry's expected
  hash via `computeHash`, and return `{ ok: false, brokenAt: r.seq }` at the first entry whose stored
  `prevHash !== running` or `hash !== expected`; otherwise `{ ok: true }`. (FR-006, FR-007, FR-009;
  Principle V.)

**Checkpoint**: An intact chain verifies `{ ok: true }`; any tampering — forged INSERT, broken link,
reorder — is detected with a `brokenAt` seq.

---

## Phase 5: Safety Invariant & Gate (Cross-Cutting)

**Purpose**: Prove the **AUDIT-CHAIN** safety property end-to-end against a real Postgres and confirm the
package is gate-green within the monorepo.

- [x] T011 **NAMED SAFETY INVARIANT** — **AUDIT-CHAIN**: author
  `packages/audit/src/audit-chain.invariant.test.ts` (Vitest `invariants` project,
  `describe.skipIf(!hasTestDb)`), constructing `AuditService` over a `createTestPool()` with migrations
  applied and a `fixedClock('2026-06-15T00:00:00.000Z')`, resetting the DB per test. Assert all four facets:
  (a) a verifiable chain where the head's `prevHash` is null and each entry's `prevHash` equals the prior
  `hash`, with `verify` → `{ ok: true }` (FR-002, SC-001); (b) linearity under 12 concurrent appends —
  exactly 12 entries, strictly increasing `seq`, each `prevHash` equal to the prior `hash`, `verify`
  `{ ok: true }` (FR-005, SC-002); (c) a forged direct INSERT with a bogus hash detected — `verify`
  `{ ok: false }` with a numeric `brokenAt` (FR-007, SC-003); (d) chains isolated per workspace — each
  workspace's head `prevHash` is null and each verifies independently (FR-009, SC-004). (Principles V, I, II.)
- [x] T012 Run the package gate: `pnpm --filter @novaflow/audit typecheck lint build` and the Vitest
  `unit` + `invariants` projects, confirming `hash.unit.test.ts` and `audit-chain.invariant.test.ts` pass
  and the workspace stays green (142 tests green total at merge). (SC-006.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately. The table/triggers already exist (no migration).
- **Foundational (Phase 2)**: Depends on Setup. `computeHash` (T003) BLOCKS both `append` (US1) and `verify`
  (US2) — neither can chain or recompute without it.
- **User Story 1 (Phase 3, P1, MVP)**: Depends on Foundational (`computeHash`). Provides `list`, which US2
  reuses.
- **User Story 2 (Phase 4, P1)**: Depends on Foundational (`computeHash`) and US1's `list`.
- **Invariant & Gate (Phase 5)**: Depends on US1 + US2 being complete (it exercises append, list, verify
  together).

### Within Each Story

- The canonical hash (T003) is fixed before any chaining code.
- Types/constructor (T005/T006) before `append` (T007) before `list` (T008) before the barrel export (T009).
- `verify` (T010) after `list` exists.
- The invariant (T011) after both stories, then the gate (T012).

### Parallel Opportunities

- **Setup**: T002 (read reuse surfaces) runs in parallel with T001 (scaffold).
- **Foundational**: T004 (`hash.unit.test.ts`) runs in parallel with the rest of US1 once `computeHash`
  (T003) exists, since it touches a different file.
- US1 and US2 implementation both live in the single `audit-service.ts` file, so they are serialized against
  each other there; the unit test (T004) and the invariant test (T011) are separate files.

---

## Implementation Strategy

### MVP First (Append + Verify)

1. Phase 1 Setup → Phase 2 Foundational (`computeHash`) → Phase 3 US1 (`append`/`list`) → Phase 4 US2
   (`verify`).
2. STOP and VALIDATE with the **AUDIT-CHAIN** invariant (Phase 5): verifiable links, linear under 12
   concurrent appends, forged INSERT detected, chains isolated per workspace.
3. Ship — the workspace audit log is now tamper-evident.

### Named Safety Invariant

**AUDIT-CHAIN** — the per-workspace audit log is a tamper-evident, linear hash chain — proven by
`packages/audit/src/audit-chain.invariant.test.ts` (verifiable links; linear under 12 concurrent appends;
forged INSERT detected; chains isolated per workspace). (Constitution Principle V; PRD §11.)

---

## Notes

- This feature creates ONE new leaf package (`@novaflow/audit`), NO migration (the `audit_log` table and
  its append-only UPDATE/DELETE triggers already exist in `packages/database`), NO route, and NO UI.
- Auto-emitting audit events from sync-server routes is a deliberate follow-up — no consumer imports
  `@novaflow/audit` yet; the service ships ready to be wired.
- Tamper-evidence is split by design (Art. V): UPDATE/DELETE are *prevented* by the DB trigger; a forged
  INSERT is *detected* by `verify` (the table must still accept legitimate appends).
- DB-backed invariant tests skip cleanly when `TEST_DATABASE_URL` is unset; the pure-hash unit test always
  runs.
