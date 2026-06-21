# Feature Specification: Monorepo Toolchain — Turborepo + pnpm + Strict TS + Vitest Gate

**Feature Branch**: `000-monorepo-tooling`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Scaffold the workspace toolchain everything else inherits: pnpm workspaces (apps/*, packages/*) + a Turborepo task graph, a strict TypeScript base with a `@novaflow/*` source-resolving path alias, ESLint flat config with import sorting, Vitest with three projects (unit / integration / invariants — the safety-invariant gate) resolving workspace source via vite-tsconfig-paths, tsup for package builds, and the hard CI gate script. Gate must be green on the empty workspace."

## User Scenarios & Testing *(mandatory)*

<!--
  This is feature 000 — the foundation the constitution's quality gates run on. NovaFlow is a pnpm +
  Turborepo monorepo (apps/*, packages/*) where every domain package is strict TypeScript, every feature
  ships a named safety-invariant test, and merge is blocked behind a hard gate (typecheck + lint + build,
  then the Vitest unit / integration / invariants projects). Nothing else can be specified, planned, or
  merged until this toolchain exists and is green. These slices, each independently verifiable, turn the
  constitution's Article IX/X requirements (strict TS, tested-and-gated, branch-per-feature gate-green)
  from prose into an executable, repeatable command.
-->

### User Story 1 - Run the whole workspace from one repo root (Priority: P1)

A NovaFlow engineer (or CI) needs a single repository root from which the entire workspace — every app
under `apps/*` and every package under `packages/*` — is installed, type-checked, linted, and built with
one set of commands, where shared packages build before the apps that depend on them. Today there is no
workspace: no `pnpm-workspace.yaml`, no Turborepo task graph, no root scripts. This story stands up pnpm
workspaces plus a Turborepo task graph (`build`, `typecheck`, `lint`, `test`) whose `^build` dependency
edges guarantee dependencies build before dependents, with `dist/**` declared as the cached build output.

**Why this priority**: This is the root of the entire build. Every later feature is a package or app in
this workspace and inherits these root scripts and this task graph. Without it there is no `pnpm install`,
no `turbo run build`, and no way to wire the gate — it is the hard prerequisite of literally everything
else in NovaFlow.

**Independent Test**: From the repository root, run `pnpm install`, then `pnpm turbo run build`,
`pnpm typecheck`, and `pnpm lint`. On the empty workspace (zero packages) every command exits 0 — Turbo
reports a clean 0-package run, ESLint reports no errors — proving the workspace and task graph resolve and
are green before any product code exists.

**Acceptance Scenarios**:

1. **Given** a clean checkout at the repository root, **When** the engineer runs `pnpm install`, **Then**
   pnpm resolves the workspace from `pnpm-workspace.yaml` (globs `apps/*` and `packages/*`) and installs
   the root dev-toolchain (Turborepo, TypeScript, ESLint, Vitest, tsup, tsx, prettier) with no error.
2. **Given** the installed workspace, **When** the engineer runs `pnpm turbo run build`, **Then** Turbo
   reads `turbo.json`, runs the `build` task across the workspace with `^build` ordering (dependencies
   before dependents), and caches each package's `dist/**` output; on the empty workspace it is a clean
   0-package run that exits 0.
3. **Given** two packages where package B depends on package A, **When** `turbo run build` runs, **Then**
   A's `build` completes before B's `build` because of the `^build` dependency edge declared in
   `turbo.json` (dependents never build ahead of their dependencies).
4. **Given** the installed workspace, **When** the engineer runs `pnpm typecheck`, **Then** Turbo runs the
   `typecheck` task (also `^build`-ordered, so a dependency's emitted declarations exist before a dependent
   is checked) and exits 0 on the empty workspace.

---

### User Story 2 - Strict, source-resolving TypeScript everywhere (Priority: P1)

Every NovaFlow package author needs one shared, maximally-strict TypeScript configuration that all
packages extend, plus a `@novaflow/*` path alias that resolves a package import to that package's
`src/index.ts` so tests and tooling read source directly without a pre-build step. Today there is no
shared tsconfig and no alias. This story adds `tsconfig.base.json` (strict, with
`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `moduleResolution: bundler`, `isolatedModules`,
`noImplicitOverride`, `noFallthroughCasesInSwitch`, declaration + sourcemaps, `noEmit`) and a root
`tsconfig.json` that extends it and maps `@novaflow/*` to `packages/*/src/index.ts`.

**Why this priority**: Strict TypeScript is a non-negotiable constraint of the constitution (Article X,
"Strict TypeScript … tested and gated"). The shared base is what every package extends; the
source-resolving alias is what lets the Vitest projects run against package source. Both are foundational
to type-safety and to the test gate, so they are P1 alongside the workspace itself.

**Independent Test**: Confirm `tsconfig.base.json` enables `strict`, `noUncheckedIndexedAccess`,
`verbatimModuleSyntax`, `moduleResolution: bundler`, and `isolatedModules`; confirm the root
`tsconfig.json` extends it and maps `@novaflow/*` → `packages/*/src/index.ts`. With those in place, an
import of `@novaflow/<pkg>` resolves to that package's `src/index.ts` and a type error anywhere fails
`pnpm typecheck`.

**Acceptance Scenarios**:

1. **Given** `tsconfig.base.json`, **When** a package extends it, **Then** that package inherits `strict`,
   `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`,
   `isolatedModules`, `moduleResolution: bundler`, `declaration` + `declarationMap` + `sourceMap`, and
   `noEmit` — the single strict baseline for the whole monorepo.
2. **Given** the root `tsconfig.json` with the `@novaflow/*` → `packages/*/src/index.ts` path mapping,
   **When** code or a test imports `@novaflow/some-package`, **Then** the import resolves to that package's
   `src/index.ts` source (no compiled artifact required) for type-checking and source-resolving tests.
3. **Given** an indexed access that could be `undefined` (e.g. `arr[i]`), **When** the code is
   type-checked under the base config, **Then** `noUncheckedIndexedAccess` surfaces it as a type error,
   not a silent `T` (proving the strictness floor).

---

### User Story 3 - The hard merge gate everything is held to (Priority: P1)

A reviewer (and CI) needs one command that decides whether a branch may merge: it must type-check, lint,
and build the workspace, then run the Vitest `unit` and `integration` projects, then run the `invariants`
project — the safety-invariant gate. Today there is no gate. This story adds the Vitest config with three
named projects (`unit`, `integration`, `invariants`) whose globs select `*.unit.test.ts`,
`*.integration.test.ts`, and `*.invariant.test.ts` under any package/app `src`, resolving workspace source
via `vite-tsconfig-paths`, plus the root `gate` script that wires the whole sequence. On the empty
workspace the gate is green via `passWithNoTests`.

**Why this priority**: The constitution's Development Workflow makes this the hard gate every feature is
merged behind ("branch-per-feature, gate-green, merge `--no-ff`"). The three Vitest projects are exactly
the unit / integration / invariants split the constitution names, and the `invariants` project is the
trust spine — the place every feature's named safety-invariant test runs. Without this script there is no
mechanical definition of "gate-green," so it is P1 foundation.

**Independent Test**: Run `pnpm gate` at the repository root on the empty workspace. It runs
`turbo run typecheck lint build`, then `vitest run --project unit --project integration`, then
`vitest run --project invariants`, and exits 0 — each Vitest project passing with no test files via
`passWithNoTests`. Adding a failing `*.invariant.test.ts` to any package's `src` makes `pnpm gate` exit
non-zero.

**Acceptance Scenarios**:

1. **Given** the Vitest config with three projects, **When** the engineer runs
   `vitest run --project invariants`, **Then** only files matching
   `{packages,apps}/*/src/**/*.invariant.test.ts` run; `unit` matches `*.unit.test.ts` and `integration`
   matches `*.integration.test.ts` — the three suites are cleanly separated by filename convention.
2. **Given** an empty workspace with no test files, **When** any Vitest project runs, **Then** it passes
   because of `passWithNoTests`, so the gate is green on a workspace that has no product code yet.
3. **Given** a test that imports `@novaflow/<pkg>`, **When** a Vitest project runs, **Then**
   `vite-tsconfig-paths` resolves the alias to the package's `src/index.ts` so the test runs against
   source (matching the tsconfig `@novaflow/*` mapping).
4. **Given** the root `gate` script, **When** `pnpm gate` runs, **Then** it executes
   `turbo run typecheck lint build` first, then the `unit` + `integration` projects with
   `--no-file-parallelism`, then the `invariants` project with `--no-file-parallelism`, failing fast if any
   stage exits non-zero.
5. **Given** a branch that type-errors, lints dirty, fails a build, or fails any of unit / integration /
   invariants, **When** `pnpm gate` runs, **Then** the script exits non-zero and the branch is not
   mergeable (the gate is hard).

---

### User Story 4 - Consistent lint & format on every file (Priority: P2)

Every contributor needs the same lint rules and formatting applied to TypeScript across the monorepo, with
import/export ordering auto-fixable, so style and a class of bugs (unused vars, unsorted imports) are
caught uniformly rather than per-developer. This story adds an ESLint flat config
(`@eslint/js` recommended + `typescript-eslint` recommended + `simple-import-sort`, with `dist`,
`node_modules`, `.turbo`, `coverage`, and `*.tsbuildinfo` ignored) and a Prettier config (semis, single
quotes, width 100, trailing commas, always-parens arrows). `pnpm lint:fix` and `eslint --fix` auto-sort
imports.

**Why this priority**: Lint and format are part of "tested and gated" (Article X) and `lint` is one of
the four Turbo tasks the gate runs, but they layer on the workspace, tsconfig, and gate that must exist
first — hence P2, not P1. They are still part of the as-built foundation: `pnpm lint` is in the gate
sequence from day one.

**Independent Test**: Run `pnpm lint` on the empty workspace — it exits 0 (ESLint flat config resolves and
finds nothing to flag). Introduce an unsorted import block or an unused variable (not `_`-prefixed) and
`pnpm lint` reports an error; `pnpm lint:fix` auto-sorts the imports.

**Acceptance Scenarios**:

1. **Given** the ESLint flat config, **When** `pnpm lint` runs on the empty workspace, **Then** it exits 0
   (the config loads `js.configs.recommended`, `typescript-eslint` recommended, and the
   `simple-import-sort` rules, and ignores `dist`/`node_modules`/`.turbo`/`coverage`/`*.tsbuildinfo`).
2. **Given** a file with an unsorted import block, **When** `pnpm lint:fix` (`eslint . --fix`) runs,
   **Then** `simple-import-sort/imports` auto-sorts the imports and the file passes.
3. **Given** an unused variable not prefixed with `_`, **When** `pnpm lint` runs, **Then**
   `@typescript-eslint/no-unused-vars` reports an error; a `_`-prefixed arg/var/caught-error is ignored.
4. **Given** the Prettier config, **When** code is formatted, **Then** it uses semicolons, single quotes,
   print width 100, trailing commas everywhere, and always-parenthesized arrow params.

---

### Edge Cases

- **Empty workspace (zero packages)**: `turbo run build/typecheck/lint` is a clean 0-package run and every
  Vitest project passes via `passWithNoTests`, so the full gate is green before any product code exists
  (the as-built acceptance condition for this feature).
- **A package depends on another package**: `^build` ordering in `turbo.json` guarantees the dependency's
  `build`/`typecheck` runs before the dependent's; a dependent never type-checks against stale or missing
  declarations.
- **Test importing a not-yet-built package**: the `@novaflow/*` alias + `vite-tsconfig-paths` resolve the
  import to the package's `src/index.ts` source, so unit/integration/invariant tests run without first
  building the imported package.
- **A safety-invariant test fails**: the `invariants` project run in `pnpm gate` exits non-zero, blocking
  merge — the trust spine the constitution mandates.
- **`esbuild` native postinstall**: pnpm blocks dependency build scripts by default; `pnpm-workspace.yaml`
  explicitly allows `esbuild` (`allowBuilds` + `onlyBuiltDependencies`) so the Vite/esbuild-based test
  runtime works.
- **Config files using `console`/`process`**: the ESLint flat config has a dedicated override block for
  `**/*.config.{js,ts}` so Node-context config files are linted appropriately.
- **Lint touching build artifacts**: `dist`, `node_modules`, `.turbo`, `coverage`, and `*.tsbuildinfo` are
  globally ignored so generated output is never linted.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The repository MUST define a pnpm workspace whose members are `apps/*` and `packages/*`
  (`pnpm-workspace.yaml`), so every app and package is installed and resolvable from one repo root.
- **FR-002**: The root MUST be a private, ESM (`"type": "module"`) package pinning the package manager to
  `pnpm@11.5.2` and requiring Node `>=20` (`package.json` `packageManager` + `engines`).
- **FR-003**: A Turborepo task graph (`turbo.json`) MUST define `build`, `typecheck`, `lint`, and `test`
  tasks, with `build` and `typecheck` (and `test`) declaring a `^build` dependency so a package's
  dependencies build before it, and `build` declaring `dist/**` as its cached output.
- **FR-004**: Root scripts MUST expose `typecheck` (`turbo run typecheck`), `lint` (`eslint .`),
  `lint:fix` (`eslint . --fix`), and `build` (`turbo run build`).
- **FR-005**: A shared `tsconfig.base.json` MUST enable strict TypeScript including `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`,
  `isolatedModules`, `moduleResolution: bundler`, `target ES2022`/`module ESNext`, `declaration` +
  `declarationMap` + `sourceMap`, `esModuleInterop`, `resolveJsonModule`,
  `forceConsistentCasingInFileNames`, and `noEmit` — the single strict baseline all packages extend.
- **FR-006**: The root `tsconfig.json` MUST extend `tsconfig.base.json` and define a `@novaflow/*` path
  alias mapping to `packages/*/src/index.ts`, so package imports resolve to source for type-checking and
  source-resolving tests.
- **FR-007**: A Vitest configuration MUST define three named projects — `unit`, `integration`, and
  `invariants` — selecting `*.unit.test.ts`, `*.integration.test.ts`, and `*.invariant.test.ts`
  respectively under `{packages,apps}/*/src/**`, each running in the `node` environment.
- **FR-008**: Each Vitest project MUST resolve the `@novaflow/*` workspace aliases via `vite-tsconfig-paths`
  so tests run against package source, and MUST set `passWithNoTests` so an empty workspace passes.
- **FR-009**: The `invariants` Vitest project MUST exist as the dedicated home for every feature's named
  safety-invariant test (the trust spine), runnable in isolation via `vitest run --project invariants`.
- **FR-010**: Root test scripts MUST expose `test` (`vitest run`), `test:unit`
  (`vitest run --project unit`), `test:integration`
  (`vitest run --project integration --no-file-parallelism`), and `test:invariants:gate`
  (`vitest run --project invariants --no-file-parallelism`).
- **FR-011**: A single `gate` root script MUST run `turbo run typecheck lint build`, then the `unit` +
  `integration` Vitest projects, then the `invariants` Vitest project (the latter two with
  `--no-file-parallelism`), failing if any stage exits non-zero — the hard, mechanical definition of
  "gate-green."
- **FR-012**: An ESLint flat config (`eslint.config.js`) MUST compose `@eslint/js` recommended,
  `typescript-eslint` recommended, and `simple-import-sort` (imports + exports as errors), with
  `@typescript-eslint/no-unused-vars` erroring except for `_`-prefixed args/vars/caught-errors, and MUST
  ignore `dist`, `node_modules`, `.turbo`, `coverage`, and `*.tsbuildinfo`.
- **FR-013**: A Prettier config (`.prettierrc.json`) MUST set semicolons, single quotes, print width 100,
  trailing commas `all`, and always-parenthesized arrow params, as the repo-wide formatting baseline.
- **FR-014**: The workspace MUST explicitly allow the `esbuild` dependency build script
  (`allowBuilds` + `onlyBuiltDependencies` in `pnpm-workspace.yaml`) so the Vite/esbuild test runtime works
  despite pnpm's deny-by-default build-script policy.
- **FR-015**: The root dev-toolchain MUST include `tsup` for package builds and `tsx` for running
  TypeScript directly, as the standard build/run tools every package can adopt.
- **FR-016**: On the empty workspace, the full gate (typecheck + lint + build + unit + integration +
  invariants) MUST be green — Turbo reports a clean 0-package run, ESLint is clean, and every Vitest
  project passes with no test files.

### Key Entities *(include if feature involves data)*

This feature introduces no runtime data model. Its "entities" are build/test configuration artifacts:

- **Workspace** (`pnpm-workspace.yaml`): the set of installable members (`apps/*`, `packages/*`) plus the
  explicit `esbuild` build-script allowance.
- **Turbo task graph** (`turbo.json`): the `build` / `typecheck` / `lint` / `test` tasks, their `^build`
  ordering edges, and the cached `dist/**` output.
- **TS base config** (`tsconfig.base.json`) + **root config** (`tsconfig.json`): the shared strict
  compiler baseline and the `@novaflow/*` → `packages/*/src/index.ts` source-resolving alias.
- **Vitest projects** (`vitest.config.ts`): the three named suites — `unit`, `integration`, `invariants` —
  with their filename-convention globs, node environment, `passWithNoTests`, and `vite-tsconfig-paths`
  alias resolution.
- **Gate** (`package.json` `gate` script): the ordered sequence (typecheck → lint → build → unit +
  integration → invariants) that defines mergeability.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the empty workspace, `pnpm gate` exits 0 — typecheck, lint, build, and all three Vitest
  projects pass — proving a green, mergeable baseline before any product code exists.
- **SC-002**: 100% of NovaFlow packages can extend a single strict tsconfig (`tsconfig.base.json`); there
  is exactly one strict baseline, not a per-package divergence.
- **SC-003**: An import of `@novaflow/<pkg>` resolves to that package's `src/index.ts` in 100% of
  type-check and Vitest runs (no compiled artifact required), via the tsconfig alias + `vite-tsconfig-paths`.
- **SC-004**: A safety-invariant test placed in any package's `src` as `*.invariant.test.ts` is picked up
  by `vitest run --project invariants` and, if it fails, makes `pnpm gate` exit non-zero — the trust spine
  is mechanically enforced from feature 000 onward.
- **SC-005**: In a graph where package B depends on package A, `turbo run build` builds A before B in 100%
  of runs (`^build` ordering), and `dist/**` outputs are cache-restored on unchanged inputs.
- **SC-006**: `pnpm lint` flags unsorted imports and non-`_` unused variables, and `pnpm lint:fix`
  auto-resolves import ordering, giving one uniform lint/format outcome across every contributor.

## Assumptions

- This is feature 000 — the toolchain seed. The acceptance condition is a green gate on the *empty*
  workspace; the first product packages (database, shared-kernel, graph-core, etc.) arrive in subsequent
  features and inherit this configuration unchanged.
- This feature ships NO `*.invariant.test.ts` of its own. It *creates the `invariants` Vitest project* —
  the home and gate for every later feature's named safety-invariant test. The trust spine is the project +
  the `gate` script wiring, not a test in this commit. (Every subsequent feature adds its own invariant
  test, e.g. `packages/database/src/append-only.invariant.test.ts`,
  `packages/crdt/src/reconstruct.invariant.test.ts`.)
- As introduced in this commit, the `@novaflow/*` alias is the single mapping `packages/*/src/index.ts` and
  the Vitest globs match `*.test.ts` only (node environment). The `@novaflow/database/testing` alias,
  jsdom/`.tsx` support, and `@testing-library/react` cleanup seen on `main` today were added by later
  frontend/database features and are out of scope for this as-built spec.
- The package manager and its version are pinned (`pnpm@11.5.2`); Node `>=20` is assumed available in dev
  and CI.
- The locked stack (TypeScript strict everywhere · pnpm workspaces + Turborepo · Vitest unit / integration
  / invariants projects) is taken from the constitution; this feature is the concrete realization of those
  Stack & Architecture constraints, not a new decision.
- DB-backed integration/invariant tests (added by later features) skip cleanly when `TEST_DATABASE_URL` is
  unset — a convention this toolchain enables but does not itself exercise (no DB code ships here).
- Web/mobile-specific test runtimes (jsdom environment, React Testing Library) are layered on by the
  frontend features that need them; the node-only Vitest baseline here is sufficient for the domain
  packages.
