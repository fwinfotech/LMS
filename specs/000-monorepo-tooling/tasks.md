# Tasks: Monorepo & Tooling

**Feature ID:** `000-monorepo-tooling` · plan: `specs/000-monorepo-tooling/plan.md`

> Foundation slice — no schema/domain/HTTP layers. Tasks reflect what was actually set up. One test
> task per testable config (Art. XX). `[P]` = parallelizable (independent files). Build in layer order.

## Phase 1 — Workspace skeleton
- [x] T001 [setup] `pnpm-workspace.yaml` globbing `apps/*` + `packages/*`; `overrides` (single `ioredis`)
  and `allowBuilds` allow-list for deterministic installs.
- [x] T002 [setup] Root `package.json`: `private`, `type: module`, `engines.node >=24`,
  `packageManager`; gate/build/test scripts; dev deps (turbo, vitest, eslint, prettier, tsx,
  lint-staged, simple-git-hooks).
- [x] T003 [setup] `.nvmrc` (`24`); `.npmrc` (`node-linker=hoisted`, `public-hoist-pattern` for
  `*prisma*`/`@prisma/*`, `strict-peer-dependencies=false`, `auto-install-peers=true`).
- [x] T004 [P][setup] `apps/` placeholders (`api`, `worker`, `web`, `admin`, `mobile`) and `packages/`
  placeholders (feature packages + the three config packages); each a `@repo/*`, `private`,
  `type: module` workspace.

## Phase 2 — Strict TypeScript base
- [x] T010 [config] `packages/config-typescript/base.json` with every strict flag (Art. XVII):
  `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
  `useUnknownInCatchVariables`, `verbatimModuleSyntax`, `isolatedModules`, ES2023, `noEmit`.
- [x] T011 [config] Variant configs `node.json` (NodeNext + `emitDecoratorMetadata`) and `react.json`
  (jsx + DOM libs) extending base; root `tsconfig.json` extends base with `noEmit` for editor tooling.

## Phase 3 — Lint & format
- [x] T020 [config] `packages/config-eslint/index.js` flat config: `no-explicit-any: error`,
  `consistent-type-imports`, `simple-import-sort`, unused-vars with `^_` escape, `no-console` warn;
  defers formatting to Prettier; loosened rules for `*.test.ts(x)` and framework apps.
- [x] T021 [test] ESLint config self-test (`index.test.ts`): non-empty array, forbids `any`, enforces
  import sorting.
- [x] T022 [config][P] Root `.prettierrc.json` + `.editorconfig`.

## Phase 4 — Test harness
- [x] T030 [config] `packages/config-vitest/index.ts` shared `basePreset` + `coveragePreset` (v8,
  thresholds start at 0).
- [x] T031 [config] Root `vitest.config.ts` defining `unit` / `integration` / `invariants` projects with
  glob routing (`*.test`, `*.integration.test`, `*.invariant.test`).
- [x] T032 [test] Vitest config self-test (`index.test.ts`): coverage + base preset wired.
- [x] T033 [setup] Root scripts `test`, `test:integration`, `test:invariants:gate`
  (`--no-file-parallelism --passWithNoTests` so the empty invariants gate is green-and-discoverable).

## Phase 5 — Turbo pipeline
- [x] T040 [config] `turbo.json` tasks `typecheck`/`lint`/`build`/`test`/`test:integration`/
  `test:invariants:gate` with `dependsOn: ^build`, `outputs`, `globalDependencies`, `globalEnv`;
  `cache: false` on integration + invariants.

## Phase 6 — Env, hooks, governance
- [x] T050 [setup] `.env.example` documenting required vars by slice; `.gitignore` ignores `.env` /
  `.env.*` and keeps `!.env.example`.
- [x] T051 [setup] `simple-git-hooks` `pre-commit` → `pnpm lint-staged` (ESLint `--fix` + Prettier on
  staged files); installed via `prepare`.
- [x] T052 [docs] `CONTRIBUTING.md` (SpecKit loop, one-PR-per-feature, the gate command),
  `.github/pull_request_template.md` (DoD + constitution), root `README.md` quickstart.

## Phase 7 — CI gate
- [x] T060 [ci] `.github/workflows/ci.yml`: pnpm + Turbo cache, Node 24 matrix, Postgres 16 + Redis 7
  services (reserved), Prisma generate + test-DB provision, then the unattended gate ordering
  **typecheck/lint/build → unit → integration → invariants**; fails closed; required on PRs.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 The `invariants` Vitest project exists, is discoverable, and the gate is green-and-empty
  (`--passWithNoTests`) — so the Art-II suites owned by 011/015/018/020/009 have a home and CI **fails
  closed** the moment they are populated. No Art-II safety logic ships in this slice.
