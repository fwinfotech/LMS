# Checklist: Bootstrap — Monorepo & Tooling

**Feature ID:** `000-monorepo-tooling`

> A quality gate, not a task list. Each item is checkable and traceable to the bootstrap plan or a
> constitution article. This is a foundation slice: many feature-level articles are **deferred by
> design** (their structure is only reserved here) — marked N/A with the owning slice.

## Foundation coverage
- [x] Workspace resolves: `pnpm-workspace.yaml` globs `apps/*` + `packages/*`; every `@repo/*` package
  installs and typechecks under the strict base.
- [x] All `apps/` (api, worker, web, admin, mobile) and `packages/` placeholders exist for later slices.
- [x] Shared config packages present: `config-typescript`, `config-eslint`, `config-vitest`.
- [x] Env vars documented by owning slice in `.env.example`; no secrets committed.

## Constitution compliance
- [x] **Governance (Art. I):** one-PR-per-feature + the SpecKit loop encoded in `CONTRIBUTING.md` and
  `.github/pull_request_template.md`.
- [x] **Strict TS (Art. XVII):** every strict flag present in `config-typescript/base.json`; `no-explicit-any`
  is an ESLint error; build fails on any type error.
- [x] **Tests / CI gate (Art. XX):** Vitest 4 workspace projects (unit/integration/invariants) +
  the three-stage CI gate incl. `test:invariants:gate`, fails closed.
- [N/A] Multi-tenancy (Art. IV) — deferred; owned by 002/006.
- [N/A] Security & authz (Art. V) — deferred; owned by 008.
- [N/A] Privacy/consent (Art. VI) — deferred; owned by 009.
- [N/A] Async/events (Art. VII/XIV) — deferred; owned by 003.
- [N/A] API semantics (Art. X) — deferred; owned by 001.
- [N/A] Contract-first (Art. XI) — deferred; owned by 001.
- [N/A] Clean/Hexagonal (Art. XII) — deferred; layers introduced by 001 (boundary lint is a stub here).
- [N/A] Frontend/a11y (Art. XVI/XIX) — deferred; owned by 004/005.
- [N/A] Observability runtime signals (Art. XIII) — deferred; owned by 001 (env keys reserved here).
- [N/A] Audit (Art. II/IX) — deferred; owned by 002/025 (the invariants gate is wired empty here).

## Tests (Art. XX)
- [x] Unit: ESLint config self-test + Vitest config self-test present and passing.
- [N/A] Integration: none yet (`test:integration` is green via `--passWithNoTests`).
- [x] `invariants` project exists, is discoverable, and the gate is green-and-empty so Art-II suites
  (011/015/018/020/009) fail closed once added.

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test` (unit) green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
- [x] `.github/workflows/ci.yml` runs the ordered gate (typecheck/lint/build → unit → integration →
  invariants) on Node 24 and is required on PRs to the default branch.
