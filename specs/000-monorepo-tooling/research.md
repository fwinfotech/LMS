# Research: Monorepo & Tooling

**Feature ID:** `000-monorepo-tooling`

Key setup decisions and rationale for the foundation slice. Grounded in the bootstrap plan prompt and
the realized configs; items derived from code (not the prompt) are marked **(inferred)**.

## Decisions

- **pnpm workspaces + Turborepo.** A single repo with `apps/*` + `packages/*` globs gives one task graph
  and a content-addressed cache; Turbo's `dependsOn: ^build` plus `outputs` makes typecheck/lint/build
  deterministic and cacheable. Chosen over Nx (heavier) and a single-package repo (no enforced layering).

- **`node-linker=hoisted` (`.npmrc`).** Required for the future React Native / Metro monorepo, which
  cannot resolve pnpm's default symlinked layout. Set up-front so 005/032 drop in cleanly.
  Additionally `public-hoist-pattern` for `*prisma*` / `@prisma/*` so Prisma 7's runtime helpers
  resolve under plain `node require` (the NestJS app), not just esbuild/Vitest. **(inferred — added when
  later slices hit Prisma-under-pnpm; documented in build-progress memory.)**

- **Strict TS as a shared base config, not per-package copies.** `@repo/config-typescript/base.json`
  centralizes every Art. XVII flag (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `verbatimModuleSyntax`, `isolatedModules`, …); `node.json` / `react.json` variants extend it. One
  source of truth means a flag can't silently drift off in one package. `noEmit` in the base makes
  typecheck a pure check; emitting builds use per-app build tsconfigs.

- **`moduleResolution: Bundler` in the base, `NodeNext` in `node.json`.** Base targets bundler/Vitest
  resolution; api/worker need NodeNext + `emitDecoratorMetadata` for NestJS DI. **(inferred from
  configs; the prompt left this "or NodeNext per app" open.)**

- **ESLint flat config with `no-explicit-any: error`.** Enforces Art. XVII's "no `any`" mechanically.
  Formatting is delegated to Prettier (`eslint-config-prettier`) to avoid lint/format conflicts;
  `simple-import-sort` keeps imports deterministic. Test files relax `no-explicit-any`; framework apps
  relax `consistent-type-imports` because erasing type imports would strip NestJS/React DI metadata
  (documented gotcha, see build-progress memory). **(inferred relaxations.)**

- **Three Vitest projects (`unit` / `integration` / `invariants`).** A single root `vitest.config.ts`
  routes by filename glob. The dedicated `invariants` project is the Art. II safety gate: created
  empty-but-wired now so the suites owned by 011/015/018/020/009 have a home, and `--passWithNoTests`
  keeps it green until then — then CI **fails closed** automatically once they land. Coverage thresholds
  start at 0 and rise as features ship.

- **CI gate ordering is the unattended enforcement point (Art. XX).** `ci.yml` runs
  `typecheck lint build → unit → integration → invariants`, fails closed, and is a required status
  check on PRs to the default branch. Postgres 16 + Redis 7 services and the Prisma generate / test-DB
  provision steps are present now but only exercised by later slices. **(inferred — DB/Redis steps are
  reserved infrastructure for 002/003.)**

- **One PR per feature (Art. I).** Codified in `CONTRIBUTING.md` and the PR template rather than a
  branch-name hook (the pre-commit hook only runs lint-staged). Foundation slices 000–005 use
  `/speckit.plan` only — no `/speckit.specify` — because they ship tooling, not behavior.

- **Secrets stay out of the repo.** `.env.example` documents every var by owning slice; `.gitignore`
  blocks `.env` / `.env.*` and keeps `!.env.example`. The validate-env-at-boot rule is documented here
  and implemented by 001.

## Deferred by design (not violations — tracked in plan.md Complexity Tracking)

- Art. XI/XII (OpenAPI + hexagonal layers) → 001; Art. IX (persistence/audit) → 002; Art. VII/XIV
  (jobs/events) → 003; Art. XVI/XIX (design system / frontend) → 004/005; Art. XIII runtime signals
  (OTel/Pino/Sentry) → 001. This slice only reserves their structure (env keys, CI plumbing, package
  placeholders, the invariants gate).
- The hexagonal domain→infra boundary lint rule is a documented stub; formalized when 001 introduces
  the layers. **(inferred — not present as an active rule.)**
