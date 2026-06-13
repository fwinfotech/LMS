# 000 — Monorepo & tooling · setup · DS,OBS · Articles I,XVII,XX

Foundation slice. This is a **`/speckit.plan`-style setup prompt** (no `/speckit.specify` — a foundation
slice ships tooling, not user-facing behavior). It scaffolds the Turborepo + pnpm-workspaces monorepo
and the cross-cutting machinery every later feature inherits: strict-TS base config, lint/format,
Vitest 4, the CI gate (`typecheck lint build` → `test:integration` → `test:invariants:gate`),
env/secrets convention, git hooks, and one-PR-per-feature governance. **Implicit dependency of every
other slice (000 is "first").** Paste the block below into `/speckit.plan`.

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking). This is the foundation
slice that makes the rest of the constitution mechanically enforceable — its deliverable is the repo
skeleton + tooling, not a runtime feature.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict, Node.js 24 LTS (pin via `.nvmrc` + root `package.json`
  `engines` + `packageManager: pnpm@9`). No runtime app code in this slice.
- Primary Dependencies: pnpm workspaces + Turborepo (turbo) for the task graph/cache; Vitest 4 as the
  test runner; ESLint (flat config) + Prettier; tsx for scripts; @changesets or simple version policy
  optional. No NestJS/Prisma/React yet — only their workspace placeholders.
- Storage: none (no DB in this slice; 002 owns persistence).
- Testing: Vitest 4 configured workspace-wide — projects for unit/integration; a dedicated
  `test:invariants:gate` project (empty-but-wired, ready for Art-II suites from 011/015/018/020/009).
- Target Platform: developer workstation + CI runner (Linux). No deployable runtime artifact.
- Project Type: SpecKit **"monorepo / workspaces"** option — pnpm-workspaces + Turborepo with `apps/`
  and `packages/`. Note the **4-app extension** (apps/api, apps/worker, apps/web, apps/admin,
  apps/mobile filled by later slices); only directory placeholders + workspace globs are created now.
- Performance Goals: a cold `pnpm install` + `turbo run typecheck lint build` completes deterministically
  in CI; warm Turbo cache hit yields ≥90% task reuse on an unchanged graph; CI gate wall-time budget
  documented (target ≤10 min on the empty skeleton).
- Constraints: strict TS flags non-negotiable (Art. XVII); the CI gate is the unattended enforcement
  point (Art. XX); one-PR-per-feature governance (Art. I); no secrets in the repo (env convention only).
- Scale/Scope: ~5 apps + ~7 packages at full build-out; this slice creates the skeleton, root configs,
  shared tsconfig/eslint/vitest presets, and the CI pipeline — zero feature logic.

Design notes (route to artifacts):
- repo layout / workspaces:
  - `pnpm-workspace.yaml` globbing `apps/*` and `packages/*`.
  - `apps/`: placeholders for `api`, `worker`, `web`, `admin`, `mobile` (README stubs only; filled by
    001/003, 005). `packages/`: placeholders for `shared-kernel`, `database`, `api-client`,
    `design-tokens`, `ui-web`, `ui-native`, `i18n`, plus `config-typescript`, `config-eslint`,
    `config-vitest` (shared presets). Each package: minimal `package.json` (name `@repo/<x>`,
    `private`, `type: module`) + `tsconfig.json` extending the base.
  - `node-linker=hoisted` in `.npmrc` (required for the future RN/Metro monorepo, frontend-stack.md).
- strict TS base (`packages/config-typescript/base.json`): `strict: true`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
  `verbatimModuleSyntax`, `isolatedModules`, `moduleResolution: bundler` (or NodeNext per app),
  `target/lib` ES2023, `noEmit` for typecheck. Variants `node.json` (api/worker) and `react.json`
  (web/admin) extend base. Root `tsconfig.json` wires project references. **Build fails on any type
  error.**
- lint/format: `packages/config-eslint` flat config (typescript-eslint type-checked rules, import
  ordering, `no-explicit-any: error`, hexagonal boundary lint stub — forbid domain→infra imports;
  formalized when 001 lands). Prettier config at root; ESLint defers formatting to Prettier.
  `.editorconfig`.
- test harness: `packages/config-vitest` exporting shared Vitest presets (coverage thresholds,
  reporters). Root scripts: `test`, `test:integration`, `test:invariants:gate` (the last resolves the
  Art-II safety-invariant suites across packages — wired now, populated later). Turbo `test` task graph.
- turbo pipeline (`turbo.json`): tasks `typecheck`, `lint`, `build`, `test`, `test:integration`,
  `test:invariants:gate` with correct `dependsOn` (`^build`), `outputs`, and cache `inputs`; remote-cache
  ready (token via env, optional).
- env/secrets convention: `.env.example` documenting required vars by app (DB/Redis/object-store/Sentry
  placeholders for later slices); `.env*` gitignored except `.env.example`; document the
  validate-env-at-boot rule that 001 will implement; never commit secrets.
- git hooks: pre-commit runs Prettier + ESLint on staged files (lint-staged) and a fast typecheck;
  pre-push/commit-msg optionally enforces the feature-ID branch/title convention (Art. I, one PR per
  feature). Hooks installed via the repo (e.g. simple-git-hooks or husky) and documented as opt-in-fast.
- CI (`.github/workflows/ci.yml`): pnpm + Turbo cache; pipeline runs
  `pnpm turbo run typecheck lint build` → `pnpm turbo run test:integration` →
  `pnpm test:invariants:gate`; matrix on Node 24; fails closed; required status check on PRs to default
  branch. This pipeline is the unattended gate referenced by the inherited DoD.
- governance docs: `CONTRIBUTING.md` codifying the SpecKit loop (specify → clarify → plan → tasks →
  analyze → implement), **one PR per feature** (branch/title tagged with the feature ID, no batching),
  the gate command, and the hard-gate slices (019/020/029). `CODEOWNERS` optional. PR template referencing
  the DoD block + the constitution.
- observability/dev-experience: root `README.md` quickstart; document that runtime observability (OTel +
  Pino + Sentry, Art. XIII) is wired by 001 — this slice only reserves the env keys and CI plumbing.
- quickstart.md: clone → `pnpm install` → `pnpm turbo run typecheck lint build` → `pnpm test` →
  `pnpm test:invariants:gate` all green on the empty skeleton; show how to add a new `apps/*` or
  `packages/*` workspace so later slices drop in cleanly.

Tests this slice ships (Art. XX): a smoke test that the workspace resolves and every `@repo/*` package
typechecks under the strict base; an ESLint config self-test (a fixture with `any` fails); a Vitest
config sanity test (the three test scripts run and the `test:invariants:gate` project is discoverable
and currently green/empty); a CI dry-run assertion that the gate ordering is `typecheck lint build →
integration → invariants`. No Art-II safety-invariant logic exists yet (owned by 011/015/018/020/009);
the gate harness is created here so those suites have a home and CI fails closed once populated.

Constitution Check (both gates): Art. I (governance + SpecKit loop encoded in CONTRIBUTING + PR
template), Art. XVII (every strict flag present in the base tsconfig; build fails on type error), Art. XX
(Vitest + the three-stage CI gate incl. `test:invariants:gate` wired). Note as deferred-by-design (not
violations): Art. XI/XII (001), Art. IX (002), Art. VII/XIV (003), Art. XVI/XIX (004/005), Art. XIII
runtime signals (001) — this slice only reserves their structure. Record these as planned follow-ons in
Complexity Tracking, not deviations.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the
tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check
at both gates.
```
