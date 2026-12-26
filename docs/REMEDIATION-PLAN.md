# Architecture Remediation Plan (Phase 0 roadmap)

> **Historical note.** Written while this repository also contained the VideoMeet (conferencing) and
> NovaFlow (workspace) products. Both were removed before the open-source release; findings about them
> no longer apply.

**Source spec:** [docs/ARCHITECTURE-REVIEW.md](./ARCHITECTURE-REVIEW.md) — 41 verified findings (4 critical, 7 high, 17 medium, 13 low).
**Authored:** 2026-06-29. **Numbering:** continues the repo's `NNN-slug` scheme from the last real feature (095) → slices **096–108**.
**Delivery:** each slice runs the standard overnight loop (schema→domain→application→infra→presentation→wire), ships **≥1 `*.invariant.test.ts`**, goes green on the full gate, and merges `--no-ff` to `main`. One line to build-progress memory per slice.

> Mapping note: every one of the 41 findings is assigned to exactly one slice below (criticals C1–C3, highs H1–H7, then the medium/low clusters). Nothing is dropped; deferrals (if any) are flagged in the slice and will go in the final report.

---

## Constitution (remediation non-negotiables)

1. **Fail-closed, always.** Every fix converts a fail-open path to fail-closed / default-deny. This is the through-line of the review (the Lumen side fails open where conferencing fails closed).
2. **Prove it with an invariant.** Each slice names its safety property and adds a `*.invariant.test.ts` that fails if the guarantee is ever violated. A red invariant is stop-the-line.
3. **No regression by tightening.** Before adding a guard/scope, audit current behavior (esp. 096 `@Public` markers, 099 query-plane). A fix that 401s a legitimately-public route or breaks a hot query is not done.
4. **Green + merged per slice.** Full gate (`turbo typecheck lint build` + vitest unit/integration + `test:invariants:gate`) before every commit; merge per slice so `main` is always shippable.
5. **Adversarial pass on the dangerous three.** 096 (auth backbone), 099 (tenant query-plane), 101 (cross-product erasure) get a skeptic-agent refute pass before merge (the review itself caught real criticals this way).
6. **Honest reporting.** Anything deferred or weakened is flagged, not silently skipped.

---

## Slice roadmap (ordered, dependency-aware)

| # | Slice | Fixes | Tier | Risk | Depends on |
|---|-------|-------|------|------|------------|
| 096 | lms-auth-default-deny | **C1** | 1 — stop bleeding | Med (audit @Public) | — |
| 097 | prod-secret-hardening | **C2** | 1 | Low | — |
| 098 | outbox-typed-claim | **C3** + outbox mediums | 1 | Low–Med | — |
| 099 | lms-tenant-interceptor | **H1** | 2 — fail-opens | **High** | — |
| 100 | tenant-model-manifest-guard | **H2** | 2 | Low | 099 (shared set) |
| 101 | cross-product-erasure | **H3** | 2 | Med–High | 100 |
| 102 | foldin-bridge-origin | **H4** | 2 | Low–Med | — |
| 103 | db-pool-budget | **H5** + shutdown/env mediums | 2 | Low–Med | — |
| 104 | dm-inbox-perf | **H6** | 3 — debt | Low | — |
| 105 | web-kit-and-theme | **H7** + web/admin dup | 3 | Med | 102 |
| 106 | gate-hardening | build-integrity mediums + fold-in test + several lows | 3 | Low | — |
| 107 | medium-security-cluster | remaining security/correctness mediums | 3 | Low–Med | 096 |
| 108 | data-arch-and-lows | 089-binding + remaining lows | 3 | Low | — |

**Hard gates:** 096's invariant ("no non-`@Public` LMS route without a Principal") gates all later presentation work. 100's DMMF manifest guard gates adding any new tenant-owned model. The invariant suite must stay green throughout.

**Parallelizable:** Tier 1 (096/097/098) are mutually independent — can land in any order or concurrently. 099+100 go together. Everything in Tier 3 is independent except 105→102.

---

## Tier 1 — Stop the bleeding (exploitable / data-losing today)

### 096 · lms-auth-default-deny  — fixes C1  *(HARD GATE: auth backbone)*
- **Property:** no non-`@Public` LMS route is reachable without an authenticated Principal; tenant-admin actions require platform/`super_admin` authority.
- **presentation/wire:** add `@UseGuards(JwtAuthGuard)` + a `super_admin`/platform `PolicyService` check to every `OrganizationsController` handler ([organizations.controller.ts:17](../apps/api/src/modules/tenants/presentation/organizations.controller.ts)); register a **global default-deny LMS auth `APP_GUARD`** that 401s unless a handler is explicitly `@Public`, mirroring the conferencing chain ([conferencing.module.ts:124-127](../apps/api/src/modules/conferencing/conferencing.module.ts)). Scope `TenantService` reads/writes to the actor's tenant.
- **Audit first (regression guard):** enumerate all LMS controllers; mark the genuinely public ones (`/v1/auth/login`, register, verify-email, health, webhooks) `@Public` *before* enabling the global guard, so nothing legitimate breaks.
- **Invariant:** `apps/api/.../lms-auth-default-deny.invariant.test.ts` — walk the Nest router; assert every LMS route either carries the auth guard or an explicit `@Public`. Plus: unauth `POST /v1/organizations` → 401.
- **Adversarial pass before merge.** Risk: a missed `@Public` 401s a real public route — mitigated by the audit + the route-enumeration test.

### 097 · prod-secret-hardening — fixes C2
- **Property:** the API refuses to boot in production with any dev-default / low-entropy signing or sealing secret.
- **config:** add a root `superRefine` to [env.schema.ts](../apps/api/src/config/env.schema.ts) that, when `NODE_ENV==='production'`, rejects `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`/`FEDERATION_SECRET_BOX_KEY`/`NOTIFICATIONS_CALLBACK_SIGNING_SECRET`/`INTEGRITY_PROCTORING_CALLBACK_SECRET` equal to their dev default (or <32 bytes). Prefer **dropping the defaults** and supplying them via a dev `.env`, matching conferencing's `JWT_SECRET`/`MFA_ENC_KEY` (base64-32, no default). Unify "mandatory-in-prod secrets" into one source of truth.
- **Invariant:** `prod-secret-rejection.invariant.test.ts` — `validateEnv({NODE_ENV:'production', ...dev-defaults})` throws; with real secrets it passes. Round-trip: signer secret === verifier secret (catches env-var drift).
- Risk: low.

### 098 · outbox-typed-claim — fixes C3 (+ stuck-`processing` reaper, serial-tick medium)
- **Property:** an outbox relay never marks an event it does not own as processed; every emitted event is delivered exactly once across both relays.
- **infra:** thread each relay's registered owned-type set into `claimBatch` ([outbox.ts:49-81](../packages/jobs/src/outbox.ts)) → `WHERE event_type = ANY($ownedTypes)`. Add a stuck-`processing` reaper (lease timeout returns stale rows to `pending`). Optional: bounded intra-tick concurrency + env-driven `batchSize`/interval; remove or wire the dead BullMQ path.
- **Invariant:** `outbox-typed-claim.invariant.test.ts` — two dispatchers with disjoint subscriber sets on one table: every event reaches its owner exactly once; no event is dropped or cross-claimed. (This is the test the current single-dispatcher integration test is blind to.)
- Risk: low–med.

---

## Tier 2 — Close the structural fail-opens

### 099 · lms-tenant-interceptor — fixes H1  *(High risk)*
- **Property:** LMS tenant-owned data from org A is never reachable by org B through the primary client, even via `findUnique`-by-non-tenant-key.
- **infra:** wrap `getClient('primary')` ([base-repository.ts](../packages/database/src/base-repository.ts) / [client.ts](../packages/database/src/client.ts)) in a Prisma `$extends` interceptor that force-injects `tenantId` + `deletedAt:null` for a registered LMS-tenant-owned model set — mirroring VideoMeet's `createTenantClient` ([tenant.ts](../packages/database/src/tenant.ts)). **Migration strategy:** introduce as an opt-in `getTenantScopedClient(tenantId)` first, move the 122 raw call sites incrementally, then flip the default — so the query-plane change is staged, not big-bang.
- **Invariant:** `lms-tenant-isolation.invariant.test.ts` — seed org A + org B; every tenant-owned model is unreachable cross-tenant through the scoped client; a non-tenant-unique `findUnique` cannot cross tenants.
- **Adversarial pass before merge.** Risk: high (touches the core query plane) — staged rollout + the invariant contain it. Vocabulary: rename VideoMeet "tenant" surfaces to "org-scope" to end the collision.

### 100 · tenant-model-manifest-guard — fixes H2  *(pairs with 099)*
- **Property:** no `organizationId`/`tenantId`-bearing model can be silently unscoped.
- **build/test:** generate-or-validate the tenant-owned set from the Prisma DMMF — every tenant-column-bearing model must be in `TENANT_OWNED_MODELS` (or 099's LMS set) **or** an explicit `EXCLUDED` set with a reason; fail the build otherwise. Reuse the existing pattern from `schema-manifest-guard.test.ts`. Resolves the live `ErasureExecution`-missing gap.
- **Invariant:** `tenant-model-manifest.invariant.test.ts`.
- Risk: low.

### 101 · cross-product-erasure — fixes H3  *(compliance)*
- **Property:** erasing the canonical LMS `Account` leaves no recoverable PII in any linked satellite.
- **application/infra:** in the LMS erasure executor, resolve `providerAccountId` per provider via `product_account_link` and invoke the conferencing + workspace erasers; add the satellite stores to `PERSONAL_DATA_STORES` (or an explicit, justified exemption).
- **Invariant:** `cross-product-erasure.invariant.test.ts` — after LMS Account erasure, `vmAccount` and `novaflow.accounts` for every link retain no recoverable PII (email/displayName/passwordHash/mfaSecretEnc).
- **Adversarial pass before merge.** Risk: med–high (3-product fan-out + compliance). Depends on 100's manifest work.

### 102 · foldin-bridge-origin — fixes H4
- **Property:** the folded conferencing surface authenticates against the real unified origin, and a misconfiguration fails loudly (not silently signed-out).
- **web:** derive the folded client base from the host's API origin + the `/v1/conferencing` prefix, injected via the bridge (not read from conferencing-web's own `VITE_API_URL`). Make `bridgeSignIn` distinguish "unlinked" (404/empty) from transport/4xx-5xx errors. ([use-auth.ts:54](../apps/conferencing-web/src/hooks/use-auth.ts), [foldin.tsx:49](../apps/conferencing-web/src/foldin.tsx))
- **Test:** a real-seam test exercising the real prefix instead of mocking `bridgeSignIn`.
- Risk: low–med.

### 103 · db-pool-budget — fixes H5 (+ shutdown-close + DATABASE_URL-in-env mediums)
- **Property:** total DB connections per replica are bounded from one validated config, and pools close on shutdown.
- **config/infra:** add `DATABASE_URL` (+ replica) and a `connection_limit`/`max` to `env.schema.ts`; set explicit env-driven pool sizes on all three constructors ([client.ts](../packages/database/src/client.ts), conferencing `database.module.ts`, novaflow `pool.ts`); register `onApplicationShutdown`→`disconnectAll()` and `onModuleDestroy`→`NOVAFLOW_POOL.end()`. Document the total-connection budget + recommend PgBouncer (transaction pooling).
- **Invariant/test:** pools are constructed with bounded `max` from env; a shutdown test asserts pools close.
- Risk: low–med.

---

## Tier 3 — Consolidation debt + gate hardening

### 104 · dm-inbox-perf — fixes H6
- Collapse the per-row N+1 in `listInbox`/`unreadCount` ([prisma-conversation.repository.ts:190](../apps/api/src/modules/discussions/direct-messages/infrastructure/prisma-conversation.repository.ts)) into set-based queries; push the keyset cursor into SQL; `unreadCount` → single `COUNT`. Test: bounded query count per request. Risk: low.

### 105 · web-kit-and-theme — fixes H7 (+ web/admin duplication)
- Extract `@repo/web-kit` (shared auth/transport/`query-client`/401-refresh) parameterized by `{storagePrefix, defaultRole}`, collapsing the byte-identical (and drifting) web/admin copies. Add a thin CSS-var theme contract from `@repo/design-tokens` that conferencing/novaflow token sets are generated to satisfy (one `ThemeProvider` drives all three) + propagate active locale through the fold bridges. Depends on 102. Risk: med.

### 106 · gate-hardening — fixes build-integrity mediums + fold-in barrel test + several lows
- ESM **boot smoke test** (boot `apps/api/dist/main.js` under the loader in CI); wire RN **jest** suites (conferencing/novaflow mobile) into the gate via `turbo run test`; resolve the `prisma migrate deploy` fiction (make it real or drop it + fix the comments); add a **real-barrel fold-in test** (import via the alias, assert the screen-name set); coverage ratchet on security-critical packages; schema-qualify `raw-sql.ts`; pin `algorithms:['HS256']`; DMMF-derive `resetDatabase()`; `db:verify-extra` trigger check; delete dead `@repo/api-client`. Risk: low. (May split if too large.)

### 107 · medium-security-cluster — remaining security/correctness mediums
- Fold `accountId` into the idempotency key ([idempotency.key.ts:9](../apps/api/src/common/idempotency/idempotency.key.ts)); add an in-flight idempotency reservation (`SET NX` before handler); verify billing-webhook HMAC over `req.rawBody` not re-serialized JSON ([conferencing/billing/webhooks.controller.ts:35](../apps/api/src/modules/conferencing/billing/webhooks.controller.ts)); forbid/scope nested writes through the VideoMeet tenant client; separate/pool the shared ioredis connection + revisit fail-open for unauth mutating routes; relocate folded `@Cron` sweepers to the worker (or leader-elect `ScheduleModule`). Invariants: idempotency-per-principal; webhook-signature-over-raw-bytes. Depends on 096. Risk: low–med.

### 108 · data-arch-and-lows — 089 binding + remaining lows
- Populate `Organization.tenantId` on the conferencing create path from the acting Account's tenant (close the 089 schema-only gap) with a non-dev startup warning if unset; document the per-product PK convention; gate on validated `AppConfigService` instead of raw `process.env` for the native auth fallback; remaining low-cluster nits. Risk: low.

---

## Suggested execution order

1. **096, 097, 098** (Tier 1 — independent, do first; smallest + most urgent).
2. **099 + 100** together, then **101**; **102**, **103** in parallel.
3. **106** early-ish (hardens the gate that protects everything after), then **104, 105, 107, 108**.

Rationale mirrors the review: the criticals are cheap and exploitable — land them before anything else, each with its invariant so the gate catches regressions. The structural fail-opens (099/100/101) are next-most-dangerous (invisible until they aren't), and the DMMF-guard pattern already exists in-repo so they're high-confidence. Tier 3 improves velocity/drift cost but doesn't gate safety, so it proceeds in parallel once the bleeding has stopped.
