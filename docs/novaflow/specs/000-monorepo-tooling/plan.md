# Implementation Plan: Monorepo Toolchain — Turborepo + pnpm + Strict TS + Vitest Gate

**Branch**: `000-monorepo-tooling` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/000-monorepo-tooling/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20)

## Summary

Scaffold the workspace toolchain every other NovaFlow feature inherits — the concrete realization of the
constitution's locked stack and quality gates (Articles IX & X, "branch-per-feature, gate-green"). Four
independently verifiable slices, all delivered in one commit on the empty workspace:

1. **pnpm workspace + Turborepo task graph (P1)** — `pnpm-workspace.yaml` globs `apps/*` and `packages/*`;
   `turbo.json` defines `build` / `typecheck` / `lint` / `test` with `^build` ordering (dependencies before
   dependents) and `dist/**` as the cached build output. Root scripts expose `typecheck`, `lint`,
   `lint:fix`, `build`.
2. **Strict, source-resolving TypeScript (P1)** — `tsconfig.base.json` is the single maximally-strict
   baseline (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `moduleResolution: bundler`,
   `isolatedModules`, declaration + sourcemaps, `noEmit`); root `tsconfig.json` extends it and maps
   `@novaflow/*` → `packages/*/src/index.ts` so imports resolve to source.
3. **The hard merge gate (P1)** — `vitest.config.ts` defines three named projects (`unit` / `integration` /
   `invariants`) by filename convention, node environment, `passWithNoTests`, alias-resolved via
   `vite-tsconfig-paths`. The `gate` root script wires `turbo run typecheck lint build` → `unit` +
   `integration` → `invariants`, the mechanical definition of mergeability. The `invariants` project is the
   trust spine — the home for every later feature's named safety-invariant test.
4. **Lint & format (P2)** — `eslint.config.js` (flat: `@eslint/js` + `typescript-eslint` +
   `simple-import-sort`, build artifacts ignored) and `.prettierrc.json` (semis, single quotes, width 100,
   trailing commas, always-parens arrows).

**Technical approach**: pure root configuration — no `src` code, no package, no migration. Nine files at
the repository root (eight config files + the pnpm lockfile). The acceptance condition is a green gate on
the *empty* workspace: Turbo reports a clean 0-package run, ESLint is clean, and every Vitest project
passes via `passWithNoTests`. This feature ships no `*.invariant.test.ts` of its own — it *creates the
`invariants` project and the gate* that every subsequent feature's invariant test plugs into.

## Technical Context

**Language/Version**: TypeScript 5.7 (strict), targeting ES2022 / module ESNext / `moduleResolution: bundler`;
Node `>=20` (`package.json` `engines`); ESM root (`"type": "module"`).

**Primary Dependencies** (root devDependencies, exact as shipped): `turbo@^2.3.3` (task graph),
`typescript@^5.7.3`, `typescript-eslint@^8.19.1`, `eslint@^9.17.0` + `@eslint/js@^9.17.0`,
`eslint-plugin-simple-import-sort@^12.1.1`, `prettier@^3.4.2`, `vitest@^3.0.0`,
`vite-tsconfig-paths@^5.1.4` (resolves `@novaflow/*` aliases inside Vitest), `tsup@^8.3.5` (package
builds), `tsx@^4.19.2` (run TS directly), `@types/node@^22.10.5`. Package manager pinned to `pnpm@11.5.2`.

**Storage**: None. This feature introduces no database, schema, or persistence. (Later features add raw
`pg` + a hand-written SQL migration runner per the constitution's deliberate deviation.)

**Testing**: Vitest with three named projects defined in `vitest.config.ts` — `unit`
(`*.unit.test.ts`), `integration` (`*.integration.test.ts`), `invariants` (`*.invariant.test.ts`), each
globbing `{packages,apps}/*/src/**`, `environment: 'node'`, `passWithNoTests: true`, aliases resolved by
`vite-tsconfig-paths`. The gate runs unit + integration together, then invariants, both with
`--no-file-parallelism`. **No test file ships in this feature** — it stands up the suites the gate runs.

**Target Platform**: Node `>=20` toolchain on developer machines and CI (Linux/macOS). The configured
test environment is `node`; browser/jsdom test runtimes are layered on later by the web/mobile features.

**Project Type**: Monorepo tooling / repository root configuration — the foundation for the
web-application + mobile + shared-package layout (`apps/*`, `packages/*`) that all later features populate.

**Performance Goals**: None as a runtime; the relevant property is build/test ergonomics — Turbo `^build`
ordering + `dist/**` caching so unchanged packages are not rebuilt, and source-resolving tests avoid a
pre-build step.

**Constraints**: One strict tsconfig baseline (no per-package divergence); `@novaflow/*` resolves to
source in both type-check and tests; the gate is hard (any stage non-zero blocks merge); the empty
workspace must be green (`passWithNoTests`, clean 0-package Turbo run); pnpm's deny-by-default build-script
policy is honored except for the explicitly-allowed `esbuild`.

**Scale/Scope**: Nine files at the repository root (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`,
`turbo.json`, `tsconfig.base.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`,
`.prettierrc.json`). Zero packages, zero apps, zero migrations at this point.

## Constitution Check

*GATE: re-checked after the configuration below. All touched principles PASS. This feature is the
machinery that the constitution's other principles are gated through, so it touches the workflow/stack
constraints directly and Articles IX & X by name.*

- **X. Clean / hexagonal architecture** — PASS. This feature establishes the *preconditions* the principle
  names: "Strict TypeScript … tested and gated." `tsconfig.base.json` is the single strict baseline
  (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`,
  `moduleResolution: bundler`); the `@novaflow/*` alias (`tsconfig.json`) is what lets framework-agnostic
  packages be imported by source from web, mobile, and tests, supporting "logic lives in framework-agnostic
  packages reused by web and mobile." No domain/infra code exists yet to violate the dependency rule — this
  feature makes the strict, package-oriented structure possible.
- **IX. API & error discipline** — PASS (foundationally). This feature ships no routes, so there is no
  envelope/error surface to validate; what it provides is the strict-TS + lint + test gate that every later
  API feature's `{ data, meta }` envelope, typed error codes, and boundary validation are *checked by*.
  The commit cites Art. IX/X precisely because it builds the gate those articles' compliance is proven
  through, not because it adds an endpoint.

These two articles are named in the commit title and are the ones this feature genuinely realizes. The
following constitution sections are also directly satisfied by the as-built configuration:

- **Stack & Architecture Constraints** — PASS. The locked stack mandates "TypeScript strict everywhere ·
  pnpm workspaces + Turborepo · … Vitest (unit / integration / invariants projects)." This feature *is*
  that line made executable: pnpm workspace (`pnpm-workspace.yaml`), Turborepo (`turbo.json`), strict TS
  (`tsconfig.base.json`), and exactly the three named Vitest projects (`vitest.config.ts`).
- **Development Workflow & Quality Gates** — PASS. The constitution defines the hard gate as
  "`pnpm turbo run typecheck lint build` plus the Vitest `unit` + `integration` + `invariants` projects."
  The root `gate` script (`package.json`) is that exact sequence. "Invariant-first — every feature ships at
  least one named safety-invariant test" is enabled here by creating the `invariants` project as the
  trust-spine home; this scaffold feature is the one exception (it has no behavior to guard), and it makes
  the convention enforceable for everything after it.

**Named safety invariant for THIS feature**: none found. This feature ships **no `*.invariant.test.ts` of
its own** — confirmed by `git show 000-monorepo-tooling --stat` (no test files in the diff; the only
`invariant` matches are commit-message and config-comment lines). It is the scaffold that *creates* the
`invariants` Vitest project and the `gate` script that every subsequent feature's named safety-invariant
test runs in (e.g. `packages/database/src/append-only.invariant.test.ts`,
`packages/crdt/src/reconstruct.invariant.test.ts`,
`packages/shared-kernel/src/lww.invariant.test.ts`). Its own correctness condition is the green gate on the
empty workspace.

Not touched by this feature (no gate impact): I Graph integrity, II Multi-tenancy, III Authorization,
IV CRDT correctness, V Temporal/append-only, VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE —
this feature adds no graph model, no workspace-scoped data, no auth, no CRDT ops, no append-only history,
no unsafe writes, no untrusted code, and no personal-data path. It is pure build/test tooling.

## Project Structure

### Documentation (this feature)

```text
specs/000-monorepo-tooling/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/ — there is no open research question, no data model, and no
API contract: this feature is configuration only.)

### Source Code (repository root) — real monorepo paths, exactly the files this feature added

```text
/Users/fwinfotech/NovaFlow/
├── package.json            # NEW: private ESM root; packageManager pnpm@11.5.2; engines node>=20;
│                           #   scripts typecheck/lint/lint:fix/build/test/test:unit/test:integration/
│                           #   test:invariants:gate/gate; root devDependencies (turbo, typescript,
│                           #   eslint(+typescript-eslint, simple-import-sort), prettier, vitest,
│                           #   vite-tsconfig-paths, tsup, tsx, @types/node)
├── pnpm-workspace.yaml     # NEW: packages = apps/*, packages/*; allowBuilds esbuild;
│                           #   onlyBuiltDependencies = [esbuild]
├── pnpm-lock.yaml          # NEW: resolved lockfile for the root devDependency tree (2292 lines)
├── turbo.json              # NEW: tasks build (dependsOn ^build, outputs dist/**), typecheck (^build),
│                           #   lint ({}), test (^build)
├── tsconfig.base.json      # NEW: strict baseline — strict, noUncheckedIndexedAccess, noImplicitOverride,
│                           #   noFallthroughCasesInSwitch, verbatimModuleSyntax, isolatedModules,
│                           #   moduleResolution bundler, target ES2022, module ESNext, declaration +
│                           #   declarationMap + sourceMap, esModuleInterop, resolveJsonModule, noEmit
├── tsconfig.json           # NEW: extends base; baseUrl .; paths @novaflow/* -> packages/*/src/index.ts;
│                           #   files: []
├── vitest.config.ts        # NEW: three projects unit/integration/invariants via a base() factory;
│                           #   include {packages,apps}/*/src/**/*.<suffix>.test.ts; environment node;
│                           #   passWithNoTests; plugins: [tsconfigPaths()]
├── eslint.config.js        # NEW: flat config — ignores (dist/node_modules/.turbo/coverage/*.tsbuildinfo),
│                           #   js.recommended + typescript-eslint.recommended + simple-import-sort
│                           #   (imports/exports error), no-unused-vars (^_ ignore), config-file override
└── .prettierrc.json        # NEW: semi true, singleQuote, printWidth 100, trailingComma all, arrowParens
                            #   always
```

**Structure Decision**: Repository-root monorepo configuration. **No package and no app is created in this
feature** — the `apps/*` and `packages/*` trees are declared by `pnpm-workspace.yaml` but are empty at this
point; the first product packages arrive in later features and inherit this configuration verbatim. The
nine files above are the complete feature boundary (confirmed by `git show 000-monorepo-tooling --stat`).

## Complexity Tracking

No constitutional deviations. This feature is the *implementation* of the constitution's locked stack and
quality gates, not a departure from them: it introduces exactly the mandated pnpm + Turborepo + strict-TS +
three-Vitest-project toolchain and the named gate sequence. The single explicit configuration concession —
allowing the `esbuild` build script in `pnpm-workspace.yaml` despite pnpm's deny-by-default policy — is a
narrow, justified allow-list entry required for the Vite/esbuild test runtime, not an architectural
deviation. Complexity Tracking is therefore not applicable.
