# Implementation Plan: Monorepo & Tooling

**Feature ID:** `000-monorepo-tooling`
**Inputs:** `speckit-prompts/bootstrap/000-monorepo-tooling.plan.md` · spec: _none_

> **No `spec.md` for this slice.** This is a foundation (bootstrap) slice: it ships cross-cutting
> tooling, not user-facing behavior, so it uses the `/speckit.plan` flow only (no `/speckit.specify`).
> Its deliverable is the repo skeleton + the machinery that makes the constitution mechanically
> enforceable — not a runtime feature.

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict, Node.js 24 LTS — pinned via `.nvmrc` (`24`), root
  `package.json` `engines.node >=24`, and `packageManager`. No runtime app code in this slice.
  _(inferred: `packageManager` is `pnpm@11.5.2` in the repo, not the `pnpm@9` named in the source prompt.)_
- **Primary Dependencies:** pnpm workspaces + Turborepo (`turbo` ^2.5) for the task graph/cache;
  Vitest 4 as the test runner; ESLint 9 flat config + `typescript-eslint` + Prettier 3; `tsx` for
  scripts; `lint-staged` + `simple-git-hooks` for the pre-commit hook. No NestJS/Prisma/React yet —
  only their workspace placeholders.
- **Storage:** none (no DB in this slice; 002 owns persistence — env keys reserved only).
- **Testing:** Vitest 4 configured workspace-wide via root `vitest.config.ts` projects:
  `unit`, `integration`, and a dedicated `invariants` project (empty-but-wired, ready for the Art-II
  safety-invariant suites owned by 011/015/018/020/009). `--passWithNoTests` keeps the empty gate green.
- **Target Platform:** developer workstation + CI runner (Linux, GitHub Actions). No deployable runtime
  artifact.
- **Project Type:** SpecKit **"monorepo / workspaces"** — pnpm-workspaces + Turborepo globbing `apps/*`
  and `packages/*`. 4-app extension reserved (`apps/api`, `apps/worker`, `apps/web`, `apps/admin`,
  `apps/mobile`, filled by later slices); only directory placeholders + workspace globs created now.
- **Performance Goals:** cold `pnpm install` + `turbo run typecheck lint build` completes
  deterministically in CI; warm Turbo cache yields high task reuse on an unchanged graph; CI gate
  wall-time budget documented (target ≤10 min on the empty skeleton).
- **Constraints:** strict TS flags non-negotiable (Art. XVII); the CI gate is the unattended
  enforcement point (Art. XX); one-PR-per-feature governance (Art. I); no secrets in the repo
  (`.env*` gitignored except `.env.example`).
- **Scale/Scope:** ~5 apps + ~7 feature packages + 3 shared config packages at full build-out; this
  slice creates the skeleton, root configs, shared tsconfig/eslint/vitest presets, git hooks, and the
  CI pipeline — zero feature logic.

## Constitution Check

- [x] Gate 1 (pre-research): no violations; deferred articles recorded in Complexity Tracking as
  planned follow-ons, not deviations.
- [x] Gate 2 (post-design): re-checked. Art. I / XVII / XX satisfied by this slice's deliverables.

## Design notes

> No `data-model.md` / `contracts/` REST routes in this slice — it ships no schema and no HTTP API.
> The `contracts/` directory is reserved for later slices. Design routes to actual artifacts below.

- **repo layout / workspaces:** `pnpm-workspace.yaml` globs `apps/*` + `packages/*` (plus `overrides`
  and `allowBuilds` for deterministic installs). `apps/`: `api`, `worker`, `web`, `admin`, `mobile`
  (placeholders, filled by 001/003/005). `packages/`: feature placeholders `shared-kernel`,
  `database`, `api-client`, `design-tokens`, `ui-web`, `ui-native`, `i18n`, plus the three shared
  presets `config-typescript`, `config-eslint`, `config-vitest`. Each package: `@repo/<x>`, `private`,
  `type: module`. `node-linker=hoisted` in `.npmrc` (required for the future RN/Metro monorepo).
- **strict TS base (`packages/config-typescript/base.json`):** `strict`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
  `useUnknownInCatchVariables`, `verbatimModuleSyntax`, `isolatedModules`, `moduleResolution: Bundler`,
  `target/lib ES2023`, `noEmit`. Variants `node.json` (api/worker — `NodeNext` + decorator metadata)
  and `react.json` (web/admin — `jsx`, DOM libs) extend base. Root `tsconfig.json` extends base with
  `noEmit` for editor tooling. **Build fails on any type error.**
- **lint/format (`packages/config-eslint/index.js`):** flat config — `typescript-eslint` recommended,
  `@typescript-eslint/no-explicit-any: error`, `consistent-type-imports`, `simple-import-sort`,
  unused-vars with `^_` escape, `no-console` warn. Prettier deferred to via `eslint-config-prettier`.
  Root `.prettierrc.json` + `.editorconfig`. _(Hexagonal boundary lint — forbid domain→infra imports —
  is named in the prompt as a stub; formalized when 001 lands; not present as a rule here. (inferred))_
- **test harness (`packages/config-vitest/index.ts` + root `vitest.config.ts`):** shared
  `basePreset` / `coveragePreset` (v8, thresholds start at 0). Root config defines the three projects;
  globs route `*.test.ts(x)` → unit, `*.integration.test.ts` → integration, `*.invariant.test.ts` →
  invariants. Root scripts `test`, `test:integration`, `test:invariants:gate`.
- **turbo pipeline (`turbo.json`):** tasks `typecheck`, `lint`, `build`, `test`, `test:integration`,
  `test:invariants:gate` with `dependsOn: ^build`, `outputs` (`dist/build/.next`, `coverage`), and
  `globalDependencies`/`globalEnv`. Integration + invariants tasks set `cache: false`.
- **env/secrets convention:** `.env.example` documents required vars by slice (DB/Redis/object-store/
  search/Sentry placeholders); `.env` + `.env.*` gitignored, `!.env.example` kept. Documents the
  validate-env-at-boot rule that 001 implements.
- **git hooks:** `simple-git-hooks` `pre-commit` runs `pnpm lint-staged` (ESLint `--fix` + Prettier on
  staged `*.ts(x)`, Prettier on `*.{js,json,md,yml,yaml}`); installed via the `prepare` script.
- **CI (`.github/workflows/ci.yml`):** pnpm + Turbo cache; Node 24 matrix; Postgres 16 + Redis 7
  services (reserved for later slices); generate Prisma client + provision test DB, then the
  unattended gate ordering **typecheck/lint/build → unit → integration → invariants**; fails closed;
  required status check on PRs to the default branch.
- **governance docs:** `CONTRIBUTING.md` (SpecKit loop, one-PR-per-feature, the gate command),
  `.github/pull_request_template.md` (DoD + constitution), root `README.md` quickstart.
- **observability/dev-experience:** runtime observability (OTel + Pino + Sentry, Art. XIII) is wired by
  001 — this slice only reserves the env keys and CI plumbing.
- **quickstart.md:** clone → `pnpm install` → gate command all green on the empty skeleton; how to add a
  new `apps/*` / `packages/*` workspace.

## Tests this slice ships (Art. XX)

- ESLint config self-test (`packages/config-eslint/index.test.ts`): asserts the shared flat config is a
  non-empty array, forbids `any`, and enforces import sorting.
- Vitest config self-test (`packages/config-vitest/index.test.ts`): asserts the v8 coverage preset and
  node base preset are wired.
- The three test scripts run on the empty skeleton; the `invariants` project is discoverable and green
  (no Art-II safety-invariant logic exists yet — owned by 011/015/018/020/009; the gate harness is
  created here so those suites have a home and CI fails closed once populated).

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| `packageManager` is `pnpm@11.5.2` (prompt said `pnpm@9`) | Repo pinned to the installed pnpm major | Pinning a stale major would drift from the lockfile / break `--frozen-lockfile` (inferred) |
| Hexagonal domain→infra boundary lint is a doc-stub, not a rule yet | No domain/infra layers exist until 001 | Adding the rule now would have nothing to lint and risk false positives |
| Art. XI/XII (001), IX (002), VII/XIV (003), XVI/XIX (004/005), XIII runtime (001) deferred | Their structure is only reserved by this foundation slice | Implementing them here would violate one-PR-per-feature (Art. I) — tracked as planned follow-ons, not violations |
