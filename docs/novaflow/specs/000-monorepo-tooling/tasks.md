# Tasks: Monorepo Toolchain — Turborepo + pnpm + Strict TS + Vitest Gate

**Feature Branch**: `000-monorepo-tooling`

**Created**: 2026-06-20

**Status**: As-built (backfilled 2026-06-20)

**Input**: Design documents from `/specs/000-monorepo-tooling/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: This feature ships NO `*.invariant.test.ts` (and no unit/integration test) of its own — it is
the scaffold that *creates* the Vitest `unit` / `integration` / `invariants` projects and the hard `gate`
script that every subsequent feature's named safety-invariant test runs in. Its own acceptance condition is
a green gate on the **empty** workspace (`passWithNoTests`, clean 0-package Turbo run). The trust spine the
constitution mandates is delivered here as the `invariants` project + the `gate` wiring; the first actual
invariant tests arrive with the first product packages.

**Organization**: Tasks are grouped by user story so each slice is independently verifiable. US1 (workspace
+ task graph) and US2 (strict TS) are the hard prerequisites of US3 (the gate); US4 (lint/format) layers on
top. All tasks are complete — this feature is built and merged (commit `d6c71f7`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Could run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- All paths are exact NovaFlow monorepo paths from the repository root `/Users/fwinfotech/NovaFlow`.

---

## Phase 1: Setup (Repository Root)

**Purpose**: Stand up the private ESM root package, pin the package manager and Node engine, and declare the
root dev-toolchain. Everything else is configuration referenced from here.

- [x] T001 Create the private ESM root `package.json` at `/Users/fwinfotech/NovaFlow/package.json`: `name`
  `novaflow`, `"private": true`, `"type": "module"`, `packageManager` `pnpm@11.5.2`, `engines.node` `>=20`.
  (FR-002.)
- [x] T002 [P] Declare the root dev-toolchain in `package.json` `devDependencies`: `turbo@^2.3.3`,
  `typescript@^5.7.3`, `eslint@^9.17.0`, `@eslint/js@^9.17.0`, `typescript-eslint@^8.19.1`,
  `eslint-plugin-simple-import-sort@^12.1.1`, `prettier@^3.4.2`, `vitest@^3.0.0`,
  `vite-tsconfig-paths@^5.1.4`, `tsup@^8.3.5`, `tsx@^4.19.2`, `@types/node@^22.10.5`. (FR-015.)
- [x] T003 Resolve and commit the lockfile `/Users/fwinfotech/NovaFlow/pnpm-lock.yaml` via `pnpm install`,
  pinning the full transitive tree for the root toolchain.

**Checkpoint**: `pnpm install` resolves and installs the root toolchain with no error.

---

## Phase 2: Foundational (Workspace + Strict TS Baseline)

**Purpose**: Define the workspace membership and the Turborepo task graph (US1) and the single strict
TypeScript baseline + source-resolving alias (US2). Both BLOCK the gate (US3) — there is no `turbo run
build/typecheck` and no `@novaflow/*` resolution without them.

**⚠️ CRITICAL**: The gate script (US3) cannot run `turbo run typecheck lint build`, and the Vitest projects
cannot resolve `@novaflow/*`, until these are in place.

### User Story 1 — Workspace + Turborepo task graph (P1)

- [x] T004 [US1] Create `/Users/fwinfotech/NovaFlow/pnpm-workspace.yaml`: `packages` globs `"apps/*"` and
  `"packages/*"`; add the `esbuild` build-script allowance (`allowBuilds: { esbuild: true }` and
  `onlyBuiltDependencies: [esbuild]`) so the Vite/esbuild test runtime is permitted under pnpm's
  deny-by-default policy. (FR-001, FR-014.)
- [x] T005 [US1] Create the Turborepo task graph `/Users/fwinfotech/NovaFlow/turbo.json`: `build`
  (`dependsOn: ["^build"]`, `outputs: ["dist/**"]`), `typecheck` (`dependsOn: ["^build"]`), `lint` (`{}`),
  `test` (`dependsOn: ["^build"]`), with the `https://turbo.build/schema.json` `$schema`. (FR-003.)
- [x] T006 [P] [US1] Add the build/lint root scripts to `package.json`: `typecheck` (`turbo run typecheck`),
  `build` (`turbo run build`), `lint` (`eslint .`), `lint:fix` (`eslint . --fix`). (FR-004.)

### User Story 2 — Strict, source-resolving TypeScript (P1)

- [x] T007 [US2] Create the strict baseline `/Users/fwinfotech/NovaFlow/tsconfig.base.json`: `target ES2022`,
  `lib ["ES2023"]`, `module ESNext`, `moduleResolution bundler`, `moduleDetection force`, `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`,
  `isolatedModules`, `esModuleInterop`, `skipLibCheck`, `resolveJsonModule`, `declaration` +
  `declarationMap` + `sourceMap`, `forceConsistentCasingInFileNames`, `noEmit`, `types: []`. (FR-005.)
- [x] T008 [US2] Create the root `/Users/fwinfotech/NovaFlow/tsconfig.json`: `extends ./tsconfig.base.json`,
  `baseUrl .`, `paths` mapping `@novaflow/*` → `packages/*/src/index.ts`, `files: []` (so the root config
  carries the alias for source-resolving tooling without compiling files itself). (FR-006.)

**Checkpoint**: `pnpm typecheck` (clean 0-package Turbo run) and `pnpm build` exit 0; `@novaflow/*` resolves
to `packages/*/src/index.ts`.

---

## Phase 3: User Story 3 — The hard merge gate (Priority: P1) 🎯 MVP

**Goal**: Define the three named Vitest projects (`unit` / `integration` / `invariants`) by filename
convention, node environment, `passWithNoTests`, alias-resolved via `vite-tsconfig-paths`, and the single
`gate` root script that wires `turbo run typecheck lint build` → unit + integration → invariants — the
mechanical definition of mergeability and the home for every later feature's named safety-invariant test.

**Independent Test**: `pnpm gate` on the empty workspace exits 0 (typecheck + lint + build clean, all three
Vitest projects pass via `passWithNoTests`); a failing `*.invariant.test.ts` placed in any package `src`
makes `pnpm gate` exit non-zero.

### Implementation for User Story 3

- [x] T009 [US3] Create `/Users/fwinfotech/NovaFlow/vitest.config.ts`: a `base(name, suffix)` factory
  producing a project with `name`, `include` `{packages,apps}/*/src/**/*.<suffix>.test.ts`,
  `environment: 'node'`, `passWithNoTests: true`, and `plugins: [tsconfigPaths()]`; export
  `defineConfig({ plugins: [tsconfigPaths()], test: { passWithNoTests: true, projects: [base('unit','unit'),
  base('integration','integration'), base('invariants','invariant')] } })`. This creates the `invariants`
  project — the trust-spine home. (FR-007, FR-008, FR-009.)
- [x] T010 [US3] Add the test root scripts to `package.json`: `test` (`vitest run`), `test:unit`
  (`vitest run --project unit`), `test:integration` (`vitest run --project integration
  --no-file-parallelism`), `test:invariants:gate` (`vitest run --project invariants --no-file-parallelism`).
  (FR-010.)
- [x] T011 [US3] Add the hard `gate` script to `package.json`:
  `turbo run typecheck lint build && vitest run --project unit --project integration --no-file-parallelism
  && vitest run --project invariants --no-file-parallelism` — fails fast if any stage exits non-zero.
  (FR-011.)
- [x] T012 [US3] Verify the gate is green on the empty workspace: `pnpm gate` exits 0 — Turbo reports a
  clean 0-package run, and the unit / integration / invariants projects each pass with no test files. (FR-016,
  SC-001, SC-004.)

**Checkpoint**: `pnpm gate` defines mergeability and is green on the empty workspace — the MVP. Every later
feature now plugs its named safety-invariant test into the `invariants` project and is held to this gate.

---

## Phase 4: User Story 4 — Lint & format (Priority: P2)

**Goal**: Apply uniform ESLint rules (with auto-fixable import sorting) and Prettier formatting across the
monorepo, with build artifacts ignored — the `lint` stage the gate already runs.

**Independent Test**: `pnpm lint` exits 0 on the empty workspace; an unsorted import block or a non-`_`
unused variable makes it error; `pnpm lint:fix` auto-sorts imports.

### Implementation for User Story 4

- [x] T013 [US4] Create the ESLint flat config `/Users/fwinfotech/NovaFlow/eslint.config.js` via
  `tseslint.config(...)`: a global `ignores` block (`**/dist/**`, `**/node_modules/**`, `**/.turbo/**`,
  `**/coverage/**`, `**/*.tsbuildinfo`); `js.configs.recommended` + `...tseslint.configs.recommended`; a
  `simple-import-sort` plugin block (`imports`/`exports` as `error`), `@typescript-eslint/no-unused-vars`
  `error` with `^_` ignore patterns for args/vars/caught-errors, `no-explicit-any` and
  `no-empty-object-type` off; and a `**/*.config.{js,ts}` override block for Node-context config files.
  (FR-012, SC-006.)
- [x] T014 [P] [US4] Create the Prettier config `/Users/fwinfotech/NovaFlow/.prettierrc.json`: `semi: true`,
  `singleQuote: true`, `printWidth: 100`, `trailingComma: "all"`, `arrowParens: "always"`. (FR-013.)
- [x] T015 [US4] Verify `pnpm lint` exits 0 on the empty workspace (flat config resolves, build artifacts
  ignored) and that `pnpm lint:fix` (`eslint . --fix`) auto-sorts imports. (SC-006.)

**Checkpoint**: One uniform lint/format outcome across every contributor; `lint` is part of the gate
sequence from day one.

---

## Phase 5: Polish & Verification

**Purpose**: Confirm the whole toolchain is green end-to-end on the empty workspace and the build ordering /
alias behaviors hold.

- [x] T016 [P] Confirm Turbo `^build` ordering and `dist/**` caching are correctly declared in `turbo.json`
  so that, once packages exist, a dependency builds before its dependent and unchanged `dist/**` outputs are
  cache-restored. (SC-005.)
- [x] T017 [P] Confirm the `@novaflow/*` alias resolves to `packages/*/src/index.ts` in both `tsconfig.json`
  (type-check) and inside Vitest via `vite-tsconfig-paths`, so future tests run against package source with
  no pre-build. (SC-003.)
- [x] T018 Run the full gate end-to-end one final time (`pnpm gate`) and confirm green on the empty
  workspace — the as-built acceptance condition for feature 000. (FR-016, SC-001.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — the root `package.json` + lockfile come first.
- **Foundational (Phase 2)**: Depends on Setup. US1 (workspace + `turbo.json`) and US2 (strict tsconfig +
  alias) BLOCK the gate — `turbo run typecheck lint build` and `@novaflow/*` resolution don't exist without
  them.
- **User Story 3 (Phase 3, P1, MVP)**: Depends on Foundational — the gate wires Turbo (US1) and runs Vitest
  projects that resolve the US2 alias.
- **User Story 4 (Phase 4, P2)**: Depends on the root scripts existing; `lint` is already in the gate
  sequence, so the ESLint config must exist for the gate's `lint` stage to be meaningful (it is part of the
  same commit).
- **Polish (Phase 5)**: Depends on all stories — final green-gate verification.

### User Story Dependencies

- **US1 (P1)**: Workspace + task graph — the root of everything; no story depends on another to be authored,
  but US3 cannot *run* without US1.
- **US2 (P1)**: Strict TS baseline + alias — independent of US1 to author; required by US3's Vitest alias
  resolution.
- **US3 (P1, MVP)**: The gate — depends on US1 (Turbo) and US2 (alias).
- **US4 (P2)**: Lint/format — the `lint` stage US3's gate already invokes.

### Within Each Story

- Setup (root `package.json` + lockfile) before any config that root scripts reference.
- `pnpm-workspace.yaml` + `turbo.json` before the `turbo run …` scripts can run.
- `tsconfig.base.json` before the root `tsconfig.json` that extends it.
- `vitest.config.ts` before the `vitest run --project …` scripts.
- The `gate` script last in `package.json` — it composes all the others.

### Parallel Opportunities

- **Setup**: T002 (devDependencies) is authored alongside T001 (root fields).
- **Foundational**: US1 files (`pnpm-workspace.yaml`, `turbo.json`) and US2 files (`tsconfig.base.json`,
  `tsconfig.json`) touch different files — authored in parallel.
- **US4**: `eslint.config.js` (T013) and `.prettierrc.json` (T014) are independent files — parallel.
- **Polish**: T016 and T017 are independent verifications — parallel.
- In practice this feature was delivered as a single commit (`d6c71f7`); the [P] markers record which files
  carry no ordering dependency on each other.

---

## Implementation Strategy

### MVP First (User Story 3 — the gate)

1. Phase 1 Setup → Phase 2 Foundational (US1 workspace/task-graph + US2 strict TS) → Phase 3 US3 (gate).
2. STOP and VALIDATE: `pnpm gate` is green on the empty workspace; a failing `*.invariant.test.ts` turns it
   red.
3. The hard merge gate now exists — every later feature is held to it.

### Incremental Delivery

1. Setup + Foundational → workspace installs, builds, type-checks; `@novaflow/*` resolves to source.
2. US3 → `pnpm gate` green on the empty workspace (MVP: mergeability defined, `invariants` project live).
3. US4 → uniform lint/format; the gate's `lint` stage is meaningful.

### Named Safety Invariant

**None ships in this feature.** Confirmed by `git show 000-monorepo-tooling --stat` (no test files in the
diff). This feature *creates* the `invariants` Vitest project and the `gate` script — the trust spine into
which every subsequent feature plugs its own named safety-invariant test (e.g.
`packages/database/src/append-only.invariant.test.ts`, `packages/crdt/src/reconstruct.invariant.test.ts`,
`packages/shared-kernel/src/lww.invariant.test.ts`). Feature 000's own correctness condition is the green
gate on the empty workspace (T012, T018).

---

## Notes

- [P] = different files, no ordering dependency. [Story] maps each task to its user story for traceability.
- This feature creates NO package, NO app, NO migration, and NO test file — it is repository-root
  configuration only (nine files; `git show 000-monorepo-tooling --stat`).
- As introduced in this commit: the `@novaflow/*` alias is the single `packages/*/src/index.ts` mapping and
  the Vitest globs match `*.test.ts` (node environment). The `@novaflow/database/testing` alias and
  jsdom/`.tsx`/RTL-cleanup support visible on `main` today were added by later features and are out of scope
  here.
- DB-backed integration/invariant tests added by later features skip cleanly when `TEST_DATABASE_URL` is
  unset — a convention this toolchain enables.
- The acceptance bar is the green gate on the empty workspace: clean 0-package Turbo run, clean ESLint, and
  every Vitest project passing via `passWithNoTests`.
