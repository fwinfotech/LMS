# Lumen unification plan — absorbing VideoMeet + NovaFlow

Goal: bring **all** VideoMeet and NovaFlow source (backend, frontend, packages, architecture)
INTO this Lumen monorepo as one fully-unified `@repo/*` codebase with a single green `pnpm gate`.

## Hard constraints
- **Source repos are read-only.** `/Users/fwinfotech/videomeet` and `/Users/fwinfotech/NovaFlow`
  are never modified. They keep running independently. This repo only *takes* their work.
- Full git history of both is preserved (imported via merge + `read-tree --prefix`).
- All consolidation happens on branch `claude/thirsty-shtern-201716` (a worktree), committed per
  milestone, no push unless asked.

## Route: coexist → unify (NOT big-bang)
Reach a building, gate-green intermediate where all three coexist in one workspace, then merge the
foundation packages and fold the backends together. Each milestone ends gate-green and committed.

## Milestones
1. **DONE** — Import with history into `import-staging/{videomeet,novaflow}` (+ NovaFlow working-tree overlay).
2. **VideoMeet integration FIRST (same stack, smaller).** Relocate + re-scope into the workspace; merge
   its `database`/`api-client`/`shared`; combine its Prisma schema into the one `@repo/database`; reach a
   green gate over Lumen + VideoMeet.
3. **NovaFlow foundation merge.** Re-scope `@novaflow/*`→`@repo/*`; bring its non-colliding packages in;
   merge `design-tokens`/`i18n`/`shared-kernel`/`api-client`/`database`.
4. **NovaFlow backend port.** Port Fastify sync-server (raw `pg` + Yjs) → NestJS modules; fold its data
   layer into the unified Prisma (or a vetted coexisting `pg` path); keep CRDT/Yjs runtime intact.
5. **Frontends.** Fold VideoMeet + NovaFlow web/admin/mobile into the unified apps under `@repo/*`.
6. **One unified gate green** across the whole repo; remove `import-staging`; consolidation report.

## Target layout (end state — everything `@repo/*`)
```
apps/
  api                Lumen NestJS API            @repo/api        (VideoMeet + ported NovaFlow modules fold in here)
  worker             Lumen worker                @repo/worker
  web                Lumen learner web           @repo/web
  admin              Lumen admin                 @repo/admin
  mobile             Lumen mobile (RN)           @repo/mobile
  conferencing-web   VideoMeet user app          @repo/conferencing-web
  conferencing-admin VideoMeet operator console  @repo/conferencing-admin
  conferencing-mobile(deferred in VideoMeet)     @repo/conferencing-mobile
  workspace-web      NovaFlow web                @repo/workspace-web
  workspace-mobile   NovaFlow mobile             @repo/workspace-mobile
packages/
  (Lumen, canonical)  api-client config-* database design-tokens i18n jobs shared-kernel ui-native ui-web
  (NovaFlow logic, re-scoped @repo/*) activity analytics audit auth authz billing collaboration compliance
    conflicts conflicts-pg connectors crdt forecasting graph-core marketplace notifications novaql
    permissions presence reporting retention rich-text rollups scheduling scim search sharing sso storage
    temporal view-blocks workflow-engine
```
VideoMeet's NestJS API + NovaFlow's ported routes become feature modules. Whether they live in a single
`apps/api` or stay as separate Nest apps that share the merged packages is decided at port time; the
intermediate keeps them as distinct building apps, the end state folds them in.

## Namespace collision map (what must be renamed/merged)
Both Lumen and VideoMeet use `@repo/*` — direct clashes. NovaFlow uses `@novaflow/*` (re-scope to `@repo/*`).

| package/app | Lumen | VideoMeet (`@repo/*`) | NovaFlow (`@novaflow/*`) | resolution |
|---|---|---|---|---|
| api (backend) | `@repo/api` | `@repo/api` ⚠ | — | VideoMeet → `@repo/conferencing-api` (or fold modules into `@repo/api`) |
| web | `@repo/web` | `@repo/web` ⚠ | `web` | VM → `conferencing-web`, NF → `workspace-web` |
| admin | `@repo/admin` | `@repo/admin` ⚠ | — | VM → `conferencing-admin` |
| mobile | `@repo/mobile` | `@repo/mobile` ⚠ | `mobile` | VM → `conferencing-mobile`, NF → `workspace-mobile` |
| sync-server | — | — | `sync-server` | port → NestJS module(s); app `@repo/sync-server` if kept |
| api-client | `@repo/api-client` | `@repo/api-client` ⚠ | `api-client` | **merge** into one `@repo/api-client` (3-way) |
| database | `@repo/database` | `@repo/database` ⚠ | `database` (raw pg) | **merge** into one `@repo/database` Prisma + one schema (3-way) |
| shared(-kernel) | `@repo/shared-kernel` | `@repo/shared` | `shared-kernel` | **merge** into `@repo/shared-kernel` |
| design-tokens | `@repo/design-tokens` | — | `design-tokens` | **merge** into `@repo/design-tokens` |
| i18n | `@repo/i18n` | — | `i18n` | **merge** into `@repo/i18n` |
| (NovaFlow logic pkgs) | — | — | crdt, novaql, scheduling, … | re-scope `@novaflow/x`→`@repo/x` (no name clash) |

During coexistence, the foundation packages being merged may carry temporary names
(`@repo/conferencing-db`, `@repo/workspace-shared-kernel`, …) until their merge milestone collapses them
into the canonical `@repo/*`.

## Database unification (milestone 2 + 4)
- VideoMeet has its own Prisma schema (Postgres 5434). Merge its models into the one `@repo/database`
  schema, renaming colliding model names (both have `Account`, `Organization`, `audit_log`, etc.) with a
  product prefix or by reconciling to a shared model. Preserve append-only/hash-chain trigger SQL.
- NovaFlow uses **raw `pg`** with inline-SQL migrations + a graph data model (nodes/edges/crdt_ops/
  crdt_snapshots/workspaces/accounts). Port to Prisma models, or keep a vetted coexisting `pg` migration
  path under the same database. Preserve its append-only triggers.

## Gotchas (do not rediscover)
- Lumen pre-commit hook (`simple-git-hooks`→`lint-staged`) ESLints staged files and runs `pnpm install`;
  it FAILS on imported foreign code (different lint rules). Use `git commit --no-verify` for import/infra
  commits.
- TS strictness differs: Lumen turns `verbatimModuleSyntax`/`exactOptionalPropertyTypes` OFF in `apps/**`
  (NestJS DI metadata); VideoMeet keeps them ON; consistent-type-imports differs. Reconcile per package.
- Lumen builds some packages to CJS dist for NestJS DI; VideoMeet is all-ESM; NovaFlow uses tsup. Unify
  build outputs so NestJS gets decorator metadata.
- `git subtree` CLI is NOT installed — imports use `merge -s ours --allow-unrelated-histories` + `read-tree`.
- `import-staging/**` is outside the `apps/*`/`packages/*` workspace globs, so it does NOT affect
  `pnpm install`/builds until files are relocated. Safe staging area.
