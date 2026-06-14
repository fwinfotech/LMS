<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan:
specs/019-integrations/plan.md
<!-- SPECKIT END -->

# VideoMeet — repo conventions (read me first)

Secure, niche-aware video conferencing SaaS (tele-law, tele-therapy, education,
fitness/coaching). DPDP-first. Governed by `.specify/memory/constitution.md`
(Articles I–XX — binding). Product blueprint + per-feature prompts:
`spec-kit-prompts.md`. Specs live in `specs/NNN-<short-name>/`.

## Layout

- `apps/api` — NestJS 11, **ESM** (`"type": "module"`, module NodeNext). OpenAPI 3.1
  emitted by `pnpm --filter @repo/api openapi:emit` → `apps/api/openapi.json` (gitignored).
- `apps/web`, `apps/admin` — Vite 7 + React 19, react-router v7 (library mode),
  TanStack Query v5, RHF + Zod, react-i18next (en + hi in `src/locales/`).
- `packages/database` — Prisma 7.8 (Rust-free). Schema: `packages/database/prisma/schema.prisma`.
  **No `url` in schema.prisma** — connection URL lives in `prisma.config.ts` (Prisma 7 requirement).
  Runtime client via `createPrismaClient()` (uses `@prisma/adapter-pg`). Generated client at
  `src/generated/prisma` (gitignored; `postinstall` regenerates). Non-declarative SQL
  (append-only triggers etc.): `prisma/migrations-extra/append_only.sql`.
- `packages/api-client` — generated openapi-typescript + openapi-fetch.
  `pnpm --filter @repo/api-client generate` (runs openapi:emit first). `src/schema.ts` is
  generated **and committed**. Frontends consume `@repo/api-client` ONLY (Article XIX).
- `packages/shared` — zod re-export, `correlationId()`, branded ID types.

## Commands (repo root)

- Gates (all must be green before any merge): `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
- DB: Postgres 17 in Docker at `postgresql://videomeet:videomeet@localhost:5434/videomeet`
  (container `videomeet-pg`). Migrations: `pnpm --filter @repo/database migrate:dev -- --name <name>`.
- Contract regen after any API change: `pnpm --filter @repo/api-client generate`.

## Hard rules

- Strict TS 5.9 via `tsconfig.base.json` (strict, noUncheckedIndexedAccess,
  exactOptionalPropertyTypes, noImplicitOverride, useUnknownInCatchVariables,
  verbatimModuleSyntax). **No `any`, no `console.log`** — lint-enforced errors.
- Runtime validation at every boundary: class-validator DTOs (global ValidationPipe
  whitelist+forbidNonWhitelisted) + Zod for external payloads.
- Tenant scoping at the data-access layer; default-deny authorization; audit events
  for every trust-relevant state change (Article XIV).
- All user-facing strings via i18n keys (en + hi), accessible components.
- Server-authoritative, idempotent scheduling (Article X).

## Gotchas (learned during scaffold — do not rediscover)

- `tsx`/esbuild emit **no decorator metadata**: `@ApiProperty` needs explicit `type:`;
  Vitest uses unplugin-swc + `.swcrc` (decoratorMetadata: true) for Nest DI in tests.
- `tsconfig.base.json` `paths` maps `@repo/*` → package **src** for typecheck;
  `tsconfig.build.json` overrides to dist for emit; vite/vitest alias to src.
- Prisma 7 client is a Proxy — `instanceof PrismaClient` is false; don't print the
  client in test assertions.
- pnpm 11: native/postinstall builds must be allowed in `pnpm-workspace.yaml`
  `allowBuilds` (already configured: @prisma/engines, @swc/core, esbuild, msw, prisma).
- `@nestjs/swagger` 11.4: OpenAPI 3.1 via `DocumentBuilder.setOpenAPIVersion('3.1.0')`.

## Standing product decisions

MVP vertical template = **Tele-therapy**; SFU = **LiveKit self-hosted in-region**
(adapter; no live server in dev/tests); payments = **Razorpay** (adapter, test mode);
email = transactional adapter (no live sends); object storage = S3-compatible adapter
targeting AWS Mumbai (filesystem fallback in dev); scheduler = @nestjs/schedule +
Postgres `FOR UPDATE SKIP LOCKED` (BullMQ when scale demands); `apps/mobile` deferred.

Analytics (018) = `apps/api/src/analytics` (`AnalyticsModule`): derived `AnalyticsDailyFact`
read-models refreshed by a server-authoritative idempotent `@Cron` sweeper
(`ANALYTICS_REFRESH_SWEEP_ENABLED`), small-cohort suppression `k`
(`ANALYTICS_MIN_COHORT_SIZE`, default 5); reads hit facts only, never hot tables; admin
dashboards use **recharts** + an accessible data-table per chart.
