# Lumen LMS

A scalable, multi-tenant Learning Management System. Backend: NestJS 11 + Prisma 7 + PostgreSQL +
Redis (clean/hexagonal, contract-first OpenAPI 3.1). Web/admin: React 19 + Vite. Mobile: bare React
Native. Built **spec-driven** with GitHub Spec Kit, governed by `.specify/memory/constitution.md`.

## Layout
```
apps/        api · worker · web · admin · mobile      (filled by slices 001/003/005)
packages/    shared-kernel · database · api-client · design-tokens · ui-web · ui-native · i18n
             config-typescript · config-eslint · config-vitest   (shared tooling presets)
.specify/    memory/constitution.md                   (governing principles)
references/  backend-stack · frontend-stack · design-system · architecture · capability-ids
docs/        lumen-feature-roadmap.md · speckit-runbook.md
scaffold/    spec-template-dod-block.md
speckit-prompts/  per-feature /speckit.specify + /speckit.plan inputs (000–032)
```

## Quickstart
```bash
pnpm install
pnpm turbo run typecheck lint build
pnpm test
pnpm test:invariants:gate
```
Use Node 24 (`nvm use`) and pnpm 11 (`corepack enable`).

## Build order
Follow `docs/speckit-runbook.md` and `docs/lumen-feature-roadmap.md` — bootstrap 000→005, then
features 006→032, one PR per feature. This repo currently contains the **000 monorepo & tooling**
skeleton; later slices fill `apps/*` and `packages/*`.

## Adding a workspace
Create `packages/<name>/` (or `apps/<name>/`) with a `package.json` (`@repo/<name>`, `private`,
`type: module`) and a `tsconfig.json` extending `@repo/config-typescript`. The pnpm-workspace globs
and Turbo task graph pick it up automatically.
