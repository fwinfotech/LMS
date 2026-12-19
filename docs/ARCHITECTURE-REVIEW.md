# Lumen Monorepo — Architecture Review

> **Historical note.** Written while this repository also contained the VideoMeet (conferencing) and
> NovaFlow (workspace) products. Both were removed before the open-source release; findings about them
> no longer apply.

## 1. Executive Summary

Lumen is an ambitious and largely well-executed physical consolidation of three formerly-independent products — Lumen LMS, VideoMeet conferencing, and NovaFlow workspace — into one Turborepo/pnpm tree, one NestJS API process, and one Postgres database. The architectural bones are strong: a clean hexagonal layering in LMS feature modules, a Postgres transactional-outbox spine that correctly delivers effectively-once semantics, a disciplined "unify identity, not storage" model with DB-enforced no-hijack/no-escalation invariants, and an unusually mature "safety-as-tests" culture (142 `*.invariant.test.ts` files gating named security guarantees). The consolidation strategy itself — sibling-mount via Vite/Metro aliases plus ambient `.d.ts` shims — is a genuinely clever way to fold standalone apps into one shell without merging their source.

The biggest risks cluster in two places. First, **two independent security holes that share a single root cause**: an unauthenticated tenant-admin surface and dev-default JWT/sealing secrets that pass production validation — together these permit unauthenticated cross-tenant takeover and trivial super_admin token forgery on a deploy-time misconfiguration. Second, **the consolidation seams themselves are under-enforced**: a dual-relay outbox race silently drops GDPR and financial events, a fold-in client points at the wrong origin, and three connection pools multiply unbounded against one database with no central tuning and no graceful shutdown. A cross-cutting theme runs through the medium findings: the merge kept three of everything (auth regimes, persistence idioms, design systems, env loaders, tenancy column conventions), and the glue holding them in single-version lockstep is hand-maintained and unguarded.

The strongest aspects are the invariant-test discipline, the DB-authoritative immutability (append-only triggers, hash-chained audit), the deliberate fail-fast/fail-closed posture in most subsystems, and the honest, well-documented decision records. Notably, several issues that would be critical in a less-disciplined codebase are mitigated by the schema (DB-level unique constraints catching idempotency races) or by an already-merged cutover. The codebase is in good health for an in-progress unification — but the four critical items below are not "in progress," they are exploitable or data-losing today.

---

## 2. Critical & High-Severity Issues (ranked)

### C1 — Unauthenticated tenant-admin surface (cross-tenant takeover)
**Where:** `apps/api/src/modules/tenants/presentation/organizations.controller.ts:17-91` (module wired `tenancy.module.ts:13`, mounted `app.module.ts:66`)

**What:** `OrganizationsController` — the LMS tenant-lifecycle surface — has no `@UseGuards(JwtAuthGuard)`, no `@Public` marker, and no module-level guard. Because LMS auth is per-controller and the only global `APP_GUARD` is `RateLimitGuard` (which is not auth and fails open on Redis loss), every route is reachable unauthenticated: `POST /v1/organizations` (create tenant), `POST /:id/suspend`, `POST /:id/archive`, `PATCH /:id`, `PATCH /:id/branding`, `PUT /:id/policies/:key`, and the `GET` reads. `TenantService` methods take the org id directly with zero actor/tenant scoping.

**Why it matters:** Anyone can read, suspend, archive, re-brand, or rewrite the policies of any tenant by id, and mint new tenants at will — unauthenticated, on the most sensitive platform surface. The inline `"authorization gating arrives with 008"` comment was never honored. This is the exact "forgot `@UseGuards` → silently public" failure the architecture map warns about, realized on the worst possible controller. 56 of 60 LMS controllers do use the guard, making this a clear anomaly, not a pattern.

**Fix:** Add `@UseGuards(JwtAuthGuard)` + a platform/super_admin `PolicyService` check to every handler and scope to the actor's tenant. Strategically, register a **global default-deny auth `APP_GUARD`** for the LMS surface that 401s unless a handler is explicitly `@Public` (mirroring conferencing's global chain), so a forgotten decorator fails closed. Add an invariant test asserting every non-`@Public` LMS route requires a Principal.

### C2 — Dev-default JWT/sealing secrets pass production validation (token forgery across all three products)
**Where:** `apps/api/src/config/env.schema.ts:17-18,35-46,66-69`; `validateEnv` at `:95-104`

**What:** `JWT_ACCESS_SECRET` (`'dev-access-secret-change-me-please'`), `JWT_REFRESH_SECRET`, `FEDERATION_SECRET_BOX_KEY`, `NOTIFICATIONS_CALLBACK_SIGNING_SECRET`, and `INTEGRITY_PROCTORING_CALLBACK_SECRET` all ship hard-coded dev defaults that satisfy `z.string().min(16)` and therefore pass `validateEnv()` in production. There is no `NODE_ENV==='production'` guard rejecting them. The conferencing stack, by contrast, *requires* `JWT_SECRET`/`MFA_ENC_KEY` (base64-32, no default) — divergent rigor in the same process.

**Why it matters:** A prod deploy that forgets to override signs every LMS access token with a secret committed to the repo. Because `verifyLmsAccessToken` is the cross-product trust spine (`modules/identity/lms-access-token.ts:16-26`, consumed by `jwt-token.service.ts:33`, conferencing `lms-bridge.ts:20`, workspace `resolve-principal.ts:148`), a forged HS256 token is accepted everywhere. On the LMS surface the escalation is **unconditional**: `JwtAuthGuard` trusts the token's `role` claim, so a forged token with `role: super_admin` (rank 5) is platform-admin. `FEDERATION_SECRET_BOX_KEY` defaulting means IdP client secrets and TOTP seeds are sealed with a known AES key and recovery codes are forgeable. Cross-product reach via the two bridges is narrowed by their requiring a pre-existing `product_account_link` and re-resolving roles from each product's DB — but identity/tenant is attacker-chosen everywhere, and the LMS super_admin path needs no precondition.

**Fix:** Add a root `superRefine` that, when `NODE_ENV==='production'`, fails boot if any secret still equals its dev default (or is under 32 bytes / low-entropy). Better: drop the defaults entirely and supply them only via a dev `.env`, matching conferencing. Unify the two env/secret systems behind one "which secrets are mandatory in prod" source of truth.

> **Note:** C1 and C2 are independent but compounding. C2 makes C1's "scope to actor's tenant" insufficient on its own (a forged super_admin token bypasses tenant scoping), and C1 makes C2 unnecessary for tenant takeover (no token needed at all). Fix both; neither covers the other.

### C3 — Dual outbox relays on one table silently drop foreign-owned events (data loss)
**Where:** `apps/worker/src/main.ts:74-93` + `apps/api/src/modules/operator-recovery/infrastructure/recovery-data-rights.worker.ts:56-71` + `packages/jobs/src/outbox.ts:126-142`

**What:** Two `OutboxDispatcher` instances poll the **same** `outbox_event` table with **disjoint** subscriber sets. `apps/worker` owns `CourseCompleted`/GST/`SubmissionReceived`/`Course*`/notification events; the in-API `RecoveryDataRightsWorker` owns **only** `DataExportRequested`/`ErasureRequested`. `claimBatch()` (`outbox.ts:49-81`) selects pending rows with **no event-type filter** and flips them to `processing`. The dispatcher calls `handler(row)` then `markProcessed` on any normal return — and both relay closures swallow the `'No subscriber registered'` error and **return normally** (`main.ts:86-89`, `recovery-worker:66`). A normal return is treated as success, so a relay that claims a row it does not own marks it `processed` permanently.

**Why it matters:** Whichever relay wins the ~1s `FOR UPDATE SKIP LOCKED` poll for a foreign-owned row consumes and drops it. This is a pure race that silently discards a fraction of legally-mandated GDPR export/erasure requests (Art-17 SLAs) and financial documents (GST tax invoices, credit notes), with **no retry path** once marked processed. Both relays run concurrently in development and production (`RecoveryDataRightsWorker` only disables under `NODE_ENV==='test'`). The single-dispatcher integration test never exercises the cross-relay interaction, so the gate is blind to it.

**Fix:** Scope each relay's claim by event type — pass the registered owned-type set into `claimBatch` so a relay only ever claims `WHERE event_type = ANY(ownedTypes)`. (Cleaner than the alternative of re-queueing on "no subscriber.") This is the highest-priority correctness fix after the two security items.

### H1 — Two non-unified tenant-isolation mechanisms with opposite failure modes; the Lumen path is opt-in and fails open
**Where:** `packages/database/src/base-repository.ts:10-37` (Lumen where-builders); `packages/database/src/tenant.ts:12-405,579-595` (VideoMeet `$extends`); NovaFlow `workspace_id`

**What:** One physical query plane spans three isolation conventions — Lumen `tenantId`, VideoMeet `organizationId`, NovaFlow `workspace_id` — with two enforcement mechanisms of **opposite default-safety**. VideoMeet's `createTenantClient` is enforced-by-default (force-injects `organizationId`, throws `TenantIsolationError` on cross-org). Lumen's `base-repository` is opt-in pure functions; nothing forces a repository to call `tenantScope()`. Worse than documented: production Lumen repos don't even use those helpers — they hand-roll `where: { ..., tenantId }` directly on the raw `getClient('primary')`. A `findUnique`-by-non-tenant-unique-key (`certificate.findUnique({ where: { serial } })`, `session.findUnique({ where: { id } })`) returns rows regardless of tenant — exactly what VideoMeet's interceptor would block.

**Why it matters:** The same DB has a fail-closed isolation story for ~200 VideoMeet models and a fail-open one for all Lumen models, with no interceptor backstop and no compile-time check. A single forgotten `tenantId` clause leaks cross-tenant rows silently. Rated high (not critical) only because Lumen repos *do* consistently hand-roll the clause today and many leak-prone lookups are followed by downstream ownership checks — it's a structural asymmetry waiting for one mistake, not a demonstrated live leak.

**Fix:** Bring Lumen up to VideoMeet's model: wrap `getClient('primary')` in a `$extends` interceptor that force-injects `tenantId` + `deletedAt: null` on a registered LMS-tenant-owned model set. At minimum, add an invariant test that every model with a `tenantId` column is reachable only through a tenant-scoped repository. Rename the VideoMeet "tenant" surfaces to "org-scope" to end the vocabulary collision.

### H2 — `TENANT_OWNED_MODELS` is a hand-curated allow-list with no schema binding (forgotten entry → silent fail-open)
**Where:** `packages/database/src/tenant.ts:12-405` (list); enforcement `:584-587`

**What:** `createTenantClient` only force-scopes models in the `TENANT_OWNED_MODELS` Set; any model not present passes through **unscoped** (`if (!TENANT_OWNED_MODELS.has(model)) return query(args)`). The Set is ~138 hand-maintained entries with dozens of *deliberate* exclusions (Plan, AddOn, AuditChainHead, InvoiceLineItem…), and zero linkage to the schema's actual `organizationId`-bearing models.

**Why it matters:** The fail-open is **already live**: the schema has 141 `organizationId` models; `ErasureExecution` declares non-nullable `organizationId` (`// tenant scope (Article VII)`) yet is absent from the Set with no documented exclusion — "forgotten" is indistinguishable from "intentionally excluded." It's saved today only because callers hit it through the raw client with manual scoping. Add a new VideoMeet org-owned model and forget to register it and it leaks cross-org with nothing to catch it. Tellingly, the repo **already implements the exact fix for a different concern** (`schema-manifest-guard.test.ts` walks the Prisma DMMF and fail-closes on unclassified PII tables) — it was simply never applied here.

**Fix:** Generate (or test-validate) the list from the Prisma DMMF: every `organizationId`-bearing model must be in `TENANT_OWNED_MODELS` or an explicit `EXCLUDED` set with a reason; fail the build otherwise. Converts a silent fail-open into a loud CI failure.

### H3 — Cross-product erasure cascade is unimplemented (erasing an LMS Account leaves recoverable PII in satellites)
**Where:** `apps/api/src/modules/identity/identity.module.ts` (no erasure wiring); `apps/api/src/modules/data-rights-completeness/domain/personal-data-stores.ts:12-31`

**What:** The LMS erasure executor fans out only across the consent `SubjectDataRegistry` (`erasure-executor.service.ts:70-72`), keyed entirely by the LMS `StoreKey` union — which has no conferencing/workspace member. `identity.module.ts` (owner of `product_account_link`) registers no eraser that fans out through the link. Conferencing and workspace each have their own internal erasers, triggered only by their own org-scoped rights flows, never by the LMS side. The planned cross-product-erasure coordinator was never built under any feature number.

**Why it matters:** An Art-17 erasure against the canonical LMS `Account` satisfies the LMS completeness invariant while linked `VmAccount`/`NfAccount` retain recoverable cleartext PII (email, displayName, passwordHash, mfaSecretEnc). The completeness gate is **green only because the satellites are absent from the manifest** — the gap is masked, not flagged. This is now sharper because `095-lms-only-cutover` is merged (LMS Account is canonical) while the accompanying erasure coordinator is missing. `product_account_link`'s `onDelete: Cascade` doesn't help — LMS erasure pseudonymizes rather than deletes, so the cascade never fires. High (not critical) only because it requires an erasure request and the data stays within one operator's trust boundary.

**Fix:** Resolve `providerAccountId` per provider via `product_account_link` and invoke the satellite erasers from the LMS executor; add the satellite stores to `PERSONAL_DATA_STORES` (or a justified, explicit exemption). Add an invariant: after LMS Account erasure, `vmAccount` and `novaflow.accounts` for every link retain no recoverable PII.

### H4 — Folded conferencing web bridge GETs the wrong path/origin → silently signed-out in the unified deployment
**Where:** `apps/conferencing-web/src/hooks/use-auth.ts:54-56` + `apps/conferencing-web/src/foldin.tsx:49-62`

**What:** `apiBaseUrl` defaults to `http://localhost:3000` (the standalone VideoMeet origin) and `bridgeSignIn` fetches `${apiBaseUrl}/me`. In the unified app, conferencing is served at `/v1/conferencing/me` on the LMS API (:3200, proxied). There is no `/v1/conferencing` segment anywhere in the base URL, and there are **no `.env` files and no `VITE_API_URL` injection** in any build script/CI — the unified `vite build` bundles `foldin.tsx` with `VITE_API_URL` undefined, so it falls back to the hardcoded `localhost:3000`. The host app talks same-origin and prefixes `/v1` itself; the folded bridge does neither. Worse, `bridgeSignIn` treats any non-ok/network failure as "no linked account" (`clearSession` + return false), so the misconfiguration doesn't error — the Meetings surface just silently renders `SignInRequired`.

**Why it matters:** The only fold currently mounted (MeetingsAccount, D3) is the first real conferencing surface and would silently show signed-out in production, undetected by the green gate (the invariant test mocks `bridgeSignIn` to resolve `true`). No single baked base URL can even satisfy both `/me → /v1/conferencing/me` and `/auth/signin → /v1/conferencing/auth/signin`, so this is structurally unfixable via `VITE_API_URL`.

**Fix:** Derive the folded client's base from the host's known API origin + the `/v1/conferencing` prefix, injected via the bridge rather than read from conferencing-web's own `VITE_API_URL`. Make `bridgeSignIn` distinguish "unlinked" (explicit 404/empty link) from transport/4xx-5xx errors so a misconfiguration surfaces loudly instead of degrading to signed-out.

### H5 — Three unbounded DB connection pools per API process, all defaulting to `max:10`, none through validated env
**Where:** `packages/database/src/client.ts:11,63`; `conferencing/database/database.module.ts:24`; `workspace/shared/workspace-db.module.ts:20` → `packages/novaflow-database/src/pool.ts:31`

**What:** The single consolidated process opens at least three independent pools — the LMS `getClient('primary')` PrismaClient, the conferencing `createPrismaClient`, and the NovaFlow raw `pg` Pool — each constructed with no `max`, defaulting to pg-pool's 10. `DATABASE_URL` carries no `connection_limit`. That's ~30 connections per replica before counting the replica client and worker fleet. The LMS and NovaFlow factories read `process.env.DATABASE_URL` directly, bypassing `AppConfigService`, so the pools are not tunable from one validated place.

**Why it matters:** At even 5-10 replicas this blows past a default Postgres `max_connections=100`, and because the pools are independent there is no single place to bound total connections. This is real, unbounded, multiplies per replica, and is operationally untunable.

**Fix:** Set an explicit, env-driven pool size on all three constructors (`?connection_limit=N` for Prisma adapters, `max: N` for the pg Pool), centralized in validated env, sized as `max_connections / replicas / pools`. Strongly consider PgBouncer (transaction pooling) given three pools plus a worker fleet share one DB; document the total-connection budget.

### H6 — N+1 in the direct-message inbox + unbounded in-memory scans on hot, polled endpoints
**Where:** `apps/api/src/modules/discussions/direct-messages/infrastructure/prisma-conversation.repository.ts:190-198` and `:263-274`

**What:** `listInbox()` first loads *all* of a member's non-archived memberships with `include: conversation`, sorts and paginates **in memory** (the keyset cursor is shaped for SQL but applied via `.slice` after full materialization), then loops the page issuing **two extra queries per row** (other participant + last message). A default page costs `1 + 2*51 ≈ 103` sequential round-trips. `unreadCount()` does the same full load and counts in a JS loop. Both back client-polled `GET` endpoints with no caching.

**Why it matters:** Classic N+1 plus an uncached `O(total conversations)` scan on hot authenticated endpoints; the worst case is a heavy-DM power user in a large tenant. Index-backed and `take`-clamped to 100, so not critical — but a real per-request fan-out on the shared (already-constrained, see H5) pool.

**Fix:** Collapse the per-row lookups into one set-based query (lateral/window join, or batch by conversation id); push the keyset cursor into SQL so the DB returns only the page; make `unreadCount` a single `COUNT` with a correlated `lastReadAt` comparison.

### H7 — Three React/i18n/design-system stacks coexist in one shell with no shared web-UI primitive layer
**Where:** `apps/{web,admin}` (@repo/ui-web + @repo/design-tokens + i18next); `apps/conferencing-web` (app-local UI + standalone i18next + `--brand-*`); `apps/novaflow-web` (@repo/novaflow-design-tokens + react-intl + `--nf-*`)

**What:** A user navigating `/meetings/*` and `/workspace/*` inside the single `apps/web` shell crosses two-to-three independent visual languages, theme engines (three disjoint CSS-var namespaces), and i18n runtimes (i18next vs react-intl) within one session. `apps/web`'s `ThemeProvider` only sets `data-theme` + reads `@repo/design-tokens`; it cannot retheme the siblings, and the bridges propagate only the principal/token — zero locale or theme propagation.

**Why it matters:** The "unification" is a routing + identity bridge, not a UI unification. Every cross-cutting UI concern (dark mode, locale switch, brand, a11y tokens) must be solved 2-3× and hand-synced, with no shared seam — and the cost compounds. Contained, well-seamed, deliberate tech debt (not a correctness/security defect), but the deepest structural drift cost in the front end.

**Fix:** Introduce a thin opt-in shared web-primitive contract: (1) one CSS-variable theme contract from `@repo/design-tokens` that conferencing/novaflow tokens are generated to satisfy, so one `ThemeProvider` drives all three; (2) have the bridges propagate the active locale into each sibling i18n instance the way they propagate the principal. Treat full design-system convergence as an explicit roadmap item.

---

## 3. Medium & Low Issues (grouped)

### Medium — Security & isolation
- **Idempotency key omits the principal** (`common/idempotency/idempotency.key.ts:9-10`): key is `idem:{tenantId}:{method}:{path}:{clientKey}` with no `accountId`; on the unauthenticated routes from C1 (`tenantId` from the attacker-controllable `X-Org-Id` header or `'global'`), two callers sharing an `Idempotency-Key` collide and the second gets the first's cached `OrgView` for 24h — cross-caller response-confusion + minor info leak. Fold `accountId` (per-IP fallback) into the key; prefer the token-derived tenantId.
- **VideoMeet tenant client doesn't scope nested writes/reads** (`tenant.ts:523-595`): `scopeArgs` only handles top-level `where`/`data`; nested `create`/`connectOrCreate` and `include`/`select` `where` get no org injection. Currently masked — no call site nests tenant-owned relation writes — but a latent fail-open. Plus the allow-list has already drifted (see H2). Forbid nested writes through the tenant client, or walk nested payloads.

### Medium — Correctness & runtime
- **Conferencing billing webhook verifies HMAC over re-serialized body, not raw bytes** (`conferencing/billing/webhooks.controller.ts:35`): `JSON.stringify(body)` won't match a real Razorpay/Stripe signature; only works because the mock signs the same canonical re-serialization. The genuine `req.rawBody` is already captured (`main.ts:25-32`) and the correct pattern exists in-repo (`workspace/monetization/billing-webhook.controller.ts:28`). Latent until a real provider is wired; same pattern in two sibling handlers. Read `req.rawBody`.
- **LMS Prisma pool + NovaFlow pg Pool never closed on shutdown** (`packages/database/src/client.ts:39-43` `disconnectAll` never called in API; `workspace-db.module.ts:20` no `onModuleDestroy`): `enableShutdownHooks()` drives Nest hooks only; the LMS singleton and `NOVAFLOW_POOL` leak on SIGTERM. In-flight queries cut, hard kills/crash loops accumulate connections. Note: `closePool()` only ends the singleton, not the injected pool — use `pool.end()` on the instance. Register an `onApplicationShutdown` calling `disconnectAll()` and an `onModuleDestroy` ending `NOVAFLOW_POOL`.
- **Idempotency interceptor has no in-flight reservation** (`idempotency.interceptor.ts:41-49`): get-then-set with no lock; concurrent same-key retries both execute. Mitigated for money flows by DB-level `@@unique([tenantId, idempotencyKey])` constraints, so medium. Reserve the key atomically (`SET NX`) before running the handler.

### Medium — Scalability
- **33 in-process `@Cron`/`@Interval` sweepers** run inside the request-serving API on every replica with no leader election (`app.module.ts:58`). Most use SKIP-LOCKED (idempotent), but all poll the shared pool every minute from every replica; `cogs-refresh.sweeper.ts` lacks SKIP-LOCKED (idempotent upsert, so no corruption, just wasted CPU). The worker already has a mode-switch model — relocate the folded conferencing sweepers there, or gate `ScheduleModule` to one elected leader.
- **Single shared ioredis connection** backs cache + rate-limit + idempotency process-wide (`infra/redis/redis.module.ts:16-23`). The real concern isn't throughput (one pipelined connection is fine) but the **correlated fail-open** under a Redis stall: rate-limiting and idempotency both degrade simultaneously precisely at peak load (a deliberate Art-VIII tradeoff). Use a small pool / separate connections; consider a Lua token-bucket; revisit fail-open for unauthenticated mutating routes.
- **Outbox relay processes events strictly serially per tick** (`outbox.ts:126-142`): batch of 50 awaited one-at-a-time, `batchSize` hardcoded. Real intra-process ceiling, but SKIP-LOCKED gives a working horizontal scale-out (run more `WORKER_MODE=worker` replicas). Add bounded intra-tick concurrency; expose `batchSize`/interval as env; add backlog/lag metrics. (The exported BullMQ path is unused dead code dragging in Redis — wire or remove.)

### Medium — Maintainability & build
- **Fold-in boundary type-checked only against hand-written ambient shims** (`apps/web/src/foldin/conferencing-screens.d.ts`): 14 bare `ComponentType` consts, hand-re-declared, with nothing keeping them in sync with the real barrels — and the Vitest gate is equally blind (every screen-barrel test uses `vi.mock`). A renamed/removed export passes tsc and the gate, failing only at runtime (loudly — React throws on first render). Add a node-env test importing the real barrels via the alias and asserting the screen-name set, or emit `.d.ts` from the sibling build.
- **`apps/web` and `apps/admin` re-implement the entire auth/transport/guard layer** instead of sharing a package; `lib/api.ts`/`query-client.ts` are byte-identical and **already drifting** (web's `Session` carries `email`, admin's doesn't — git-proven, added to one copy in feature 034). Security-relevant 401→refresh→retry duplicated. Extract `@repo/web-kit` (or fold into `@repo/ui-web`) parameterized by `{storagePrefix, defaultRole}`.
- **Three persistence idioms against one DB, none through validated env** (`client.ts:25,59`; `workspace-db.module.ts:20`; `conferencing/database/database.module.ts:25`): module-singleton `getClient` (122 call sites), conferencing DI PrismaClient, workspace raw pg Pool — all reading `process.env.DATABASE_URL` directly. (Note: a *missing* `DATABASE_URL` does fail boot via the conferencing loader; the residual gap is presence-only validation, no format check, and no single canonical env source.) Add `DATABASE_URL` to `env.schema.ts`; centralize client construction.
- **Single-version enforcement held together by fragile peer-injection hacks** (`pnpm-workspace.yaml`): conferencing-web/admin declare `react-router 7.17.0` while the override forces `7.18.0` — declared deps lie about resolution; dual zod (3+4) and dual vite (6+7) majors persist via `packageExtensions`. (One injected peer for `unplugin` is already dead/orphaned.) The store does *not* contain two react-router copies — the override fully collapses — so the catastrophic framing is latent, not present. Converge declared versions to the override target; add a `pnpm why` dedupe CI check.
- **Build gate is hollow for several apps and for coverage** (`turbo.json:7-10`): worker/novaflow-mobile `build = tsc --noEmit` (no artifact, turbo caches empty); mobile/conferencing-mobile have no build script; `@repo/config-vitest` coverage thresholds pinned to 0 **and not even wired in** (root `vitest.config.ts` has no coverage block). Split `typecheck` out of the no-emit `build`s; raise coverage thresholds incrementally on security-critical packages with a ratchet.
- **`apps/api` ESM strategy is a self-imposed standing liability** (`tsconfig.json:5-6` bundler resolution + `tools/esm-resolve-hook.mjs`): build-time bundler resolution / runtime Node ESM mismatch bridged by a custom, **untested**, production-boot-critical loader hook re-adding extensionless resolution for ~6.9k imports; `paths` couple in-editor typecheck to package build order. Add a CI smoke test that boots `dist/main.js` under the loader; document the deviation; point `paths` at `src`.
- **`prisma migrate deploy` path is non-functional** (`packages/database/package.json:27`): no `prisma/migrations` dir exists, yet `db:deploy` runs `prisma migrate deploy` and 31 `append_only.sql` comments claim triggers are "pasted into the generated `<timestamp>_<feature>/migration.sql` tail" — those files were never produced. The only working path is `db:setup` (push + extra + seed), which is what CI runs. Partially self-documented as a deliberate deferral, but a teammate trusting the documented declarative path gets an empty schema. Either make migrate-deploy real or delete the fiction (drop `migrations.path`, rewrite `db:deploy` to push+extra, fix the comments/docs).

### Medium — Data architecture
- **089 org→tenant binding is schema-only** (`conferencing/organizations/organizations.service.ts:64-66`): `Organization.tenantId` (nullable FK) is added but no write path populates it, so every conferencing-provisioned Account falls back to `BOOTSTRAP_TENANT_ID` — multi-tenant identity collapses to one tenant in practice. Documented as a tracked phased deferral (090 was meant to populate it), and the fallback writes a real tenant row, so medium. Populate `tenantId` on the create path from the acting Account's tenant, or explicitly defer with a tracked backfill + non-dev startup warning.

### Medium — Build integrity
- **The gate never runs the React Native jest suites** (`apps/conferencing-mobile` + `apps/novaflow-mobile`, ~53 jest files): the gate's test phase is direct Vitest project runs, never `turbo run test`, and these apps run on jest, excluded from all Vitest projects. (Note: `apps/mobile`'s 10 vitest files — including the safety-critical offline/idempotency tests — *are* in the gate, so the most critical mobile logic is covered.) Wire `turbo run test` (or an explicit jest stage) into the gate; document loudly that the conferencing/novaflow mobile UI suites are otherwise outside it.

### Low (grouped)
- **JWT verification doesn't pin `algorithms: ['HS256']`** (`jwt-token.service.ts:32-45,64-65`; `identity/lms-access-token.ts:16-26`): defense-in-depth only — jsonwebtoken v9 already auto-restricts to HS algs for a string secret and rejects `none`. Pin the allowlist anyway; centralize the secret read with a round-trip invariant test so signer/verifier env-var drift fails fast.
- **Native conferencing/workspace auth fallback hinges on `NODE_ENV`** (`lms-bridge.ts:53-57`; `resolve-principal.ts:239-243`): already closed-by-default in production and tested; the only residual is a deploy omitting `NODE_ENV` entirely (typos fail boot via the zod enum). Gate on the validated `AppConfigService` rather than raw `process.env`.
- **`selectForUpdateSkipLocked` builds unqualified `SELECT * FROM "<table>"`** (`raw-sql.ts:22`): relies on `search_path` across two schemas with a colliding `audit_log` — but the function is dead code (the real picker inlines its own SQL) and the three pickable tables are public-only. Schema-qualify to `"public"."<table>"` for robustness at zero cost.
- **Inconsistent PK strategy** (Lumen uuid v7, VideoMeet v4, NovaFlow db-gen): only VideoMeet genuinely forfeits index locality (NovaFlow mints v7 in app code; its crdt_ops use BigInt autoincrement — better locality). Document the per-product convention; consider v7 for the highest-insert VM tables (chat_message, audit_event).
- **Test harness `resetDatabase()` truncates only Lumen public tables** (`testing/harness.ts:19`): vm_*/novaflow tables aren't reset, but the affected suites are isolated by construction (per-id seeding with random UUIDs; novaflow uses its own harness). Generate the reset list from the DMMF + a coverage test to prevent future drift.
- **Append-only triggers can silently no-op via `to_regclass` guards** if `db:extra` runs against a partial schema — but the canonical path is a single atomic `db:push` where all tables exist, and the core ledgers (audit_log, consent_record, refund) use *unconditional* `CREATE TRIGGER` that raises loudly. Add a post-apply `db:verify-extra` asserting expected triggers exist; run it in CI.
- **`@repo/api-client` is orphaned dead weight** (`packages/api-client/package.json`): no build, ships raw TS as `main`, zero consumers, `index.ts` is `export {}`. Inert (private, unconsumed). Delete it (and `openapi-fetch`/`openapi-typescript`) or finish wiring it.
- **`node.json` NodeNext preset extended by nobody**, **two react-native@0.86.0 instances from a spurious `supports-color` peer**, **build no-op for ~4 apps**, **declared-vs-resolved version drift**: a cluster of config-hygiene/build-contract nits — all green today, all latent. Pick one resolution story and make config reflect it; converge declared versions to overrides; rename no-emit `build`→`typecheck`.

---

## 4. Enhancement Opportunities (ranked by value/effort)

1. **Global default-deny auth guard for the LMS surface** *(high value, low effort)* — A single `APP_GUARD` that 401s unless `@Public` converts the entire class of "forgot `@UseGuards`" bugs (C1) from fail-open to fail-closed, and complements the idempotency-key and tenant-isolation fixes. Mirrors conferencing's existing global chain. This is the single highest-leverage structural change.
2. **DMMF-derived guards for tenant scope and reset lists** *(high value, low effort)* — The repo already has the pattern (`schema-manifest-guard.test.ts`). Apply it to `TENANT_OWNED_MODELS` (H2), the Lumen tenant-owned set (H1), and `resetDatabase()`. Turns three silent fail-opens into loud CI failures with a few dozen lines each.
3. **One validated env + secret source of truth** *(high value, medium effort)* — Unify the LMS `AppConfigService` and conferencing `loadApiEnv` so "which secrets are mandatory in prod" lives in one place; add `DATABASE_URL` (+ replica) and the prod-default-rejection `superRefine` (C2). Closes the secret-rigor asymmetry and the persistence-env gap together.
4. **Event-type-scoped outbox claim** *(high value, low effort)* — Fixes C3 and hardens the relay against any future second consumer. Pair with a stuck-`processing` reaper (lease timeout returning stale rows to `pending`) noted in the subsystem map.
5. **Centralized DB connection budget + PgBouncer** *(high value, medium effort)* — Bound all three pools from validated env and front Postgres with transaction pooling (H5). Necessary before any meaningful horizontal scaling.
6. **`@repo/web-kit` shared client + thin theme/locale contract** *(medium value, medium effort)* — Collapses the byte-identical web/admin auth layer and gives the fold an opt-in seam for theme/locale propagation (H7), retiring the most expensive front-end drift.
7. **Boot smoke test for `apps/api` under the ESM loader + wire mobile tests into the gate** *(medium value, low effort)* — Closes two "green gate, breaks in prod / untested surface" holes.
8. **Bounded intra-tick outbox concurrency + relay metrics** *(medium value, medium effort)* — Raises async throughput ceiling and gives operational visibility into backlog/lag.

---

## 5. Cross-Cutting Themes

**Three-products-in-one tension is the master theme.** Almost every finding traces back to the consolidation keeping *three of everything*: three auth regimes (per-controller LMS JwtAuthGuard, global conferencing chain, per-controller workspace guard), three persistence idioms against one DB, three tenancy column conventions (`tenantId`/`organizationId`/`workspace_id`) with two opposite-safety enforcement mechanisms (H1/H2), three design systems and i18n runtimes (H7), two env loaders with divergent secret rigor (C2), and two outbox relays on one table (C3). The merge was done *physically* (one tree, one process, one DB) but the products remain *logically* three — and the friction lives at every boundary where one product's assumption meets another's.

**The fold/sibling-mount strategy is elegant but its correctness is under-enforced.** The Vite/Metro alias + ambient `.d.ts` shim trick is genuinely clever and keeps siblings independently buildable. But the type boundary is a hand-maintained duplicate of each barrel's public API that nothing keeps in sync (medium fold-in finding), the bundle boundary's base-URL coupling is wrong and silent (H4), and the gate mocks past the seam. The fold works today by convention and coincidence (14==14 screens, the lone mounted surface), not by enforcement. Every fold-related issue would be caught by one cheap test that exercises the *real* seam (real barrel imports, real URL prefix, real boot).

**Identity unification is the best-designed subsystem and also the source of the sharpest compliance gap.** "Unify identity, not storage" is the right call, the no-hijack/no-escalation invariants are DB-enforced and tested, and the bridges correctly re-resolve roles per product. But the unification is *forward-only*: it provisions and links satellites well, yet never propagates **erasure** (H3) or **tenant binding** (089 medium) back out — so the canonical-Account cutover (`095`) shipped without its erasure coordinator, leaving orphaned PII. The pattern is mature; the lifecycle is half-built.

**Fail-open vs fail-closed is inconsistently applied across the same process.** The codebase has a strong fail-closed culture (default-deny conferencing RBAC, fail-fast env, registry-completeness boot checks, DB-authoritative auth) — but the *Lumen* side repeatedly fails open precisely where it matters: opt-in tenant scoping (H1), forgotten guards going public (C1), the hand-curated allow-list (H2), dev-default secrets passing prod validation (C2), and rate-limit/idempotency degrading silently on Redis loss. Conferencing got the safety defaults; Lumen often did not. Aligning Lumen to conferencing's fail-closed posture is the through-line for most of the security fixes.

**The dual react-native and the mobile fold are the least-mature surface** — but accurately scoped as such. The RN duplication is cosmetic (a `supports-color` peer artifact, JS-deduped by Metro), the screen fold is flagged `needs-human`, and the media plane is an inert mock. This is honest, documented, in-progress work, not hidden debt.

---

## 6. Recommended Sequencing

**First — stop the bleeding (security + data loss; days, not weeks).** These are exploitable or actively dropping data today, and the fixes are small and self-contained:
1. C1 — add `@UseGuards` + authz to `OrganizationsController`, then land the **global default-deny LMS auth guard** (Enhancement 1) so no other controller can repeat it.
2. C2 — add the prod-default-rejection `superRefine` and unify the secret source of truth (Enhancement 3, secret half).
3. C3 — scope the outbox `claimBatch` by owned event type; add the stuck-`processing` reaper.

These three are independent and parallelizable; none requires the others. Add the missing invariant tests (no non-`@Public` route without a Principal; no foreign-owned event marked processed) so the gate catches regressions.

**Second — close the structural fail-opens and the silent prod-breakers (weeks).** Convert latent landmines into loud failures:
4. H1 + H2 — the Lumen `$extends` tenant interceptor and the DMMF-derived allow-list guard (Enhancement 2). Same mechanism, do them together.
5. H3 — implement the cross-product erasure cascade through `product_account_link` (compliance; pairs naturally with the H2 manifest work).
6. H4 — inject the host origin + `/v1/conferencing` prefix into the fold bridge; add a real seam test. (Cheap, unblocks the only mounted conferencing surface.)
7. H5 — bound the three connection pools via validated env (Enhancement 3, DB half).

**Third — pay down the consolidation debt and harden the gate (ongoing).** Lower urgency, higher effort, compounding payoff:
8. H6 — fix the DM N+1/scan (isolated perf win, relieves pool pressure).
9. H7 — the shared web-primitive/theme/locale contract + `@repo/web-kit` extraction (Enhancement 6).
10. The build-integrity and migration cluster: boot smoke test under the ESM loader, wire mobile jest into the gate, resolve the `migrate deploy` fiction, converge the single-version overrides, and raise coverage thresholds with a ratchet.

Rationale for the order: the criticals are cheap and exploitable — fix them before anything else. The structural fail-opens (H1/H2/H3) are the next-most-dangerous because they're invisible until the day they aren't, and the DMMF-guard pattern already exists in-repo, so they're low-effort high-confidence. Everything in the third tier improves velocity and reduces drift cost but does not gate safety, so it can proceed in parallel once the bleeding has stopped.