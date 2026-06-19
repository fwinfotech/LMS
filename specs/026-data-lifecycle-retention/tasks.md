# Tasks: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention` · plan: `specs/026-data-lifecycle-retention/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built in
> `apps/api/src/modules/retention/`.

## Phase 1 — Setup
- [x] T001 [setup] Create `modules/retention/` (single-file module pattern, like 025) under
  `apps/api/src/modules`; reuse `@repo/database`, `@repo/shared-kernel`, feature-008 `AuthModule`,
  feature-025 `PrismaAuditAdapter`. No new dependencies. (RET)

## Phase 2 — Schema & data model
- [x] T010 [schema] No new tables — reuse the feature-002 `deleted_at` soft-delete column already on
  `media_asset`, `course`, `lesson`, `assessment`, `user_profile`, `accounts`, `departments`, `tenants`;
  reuse the 002 append-only triggers on `audit_log`/`consent_record`. Confirm each purgeable table
  exposes `id` + `deleted_at` and each owned table carries `tenant_id` (org root keyed on `id`). (RET)
- [x] T011 [test] Integration setup proving `deleted_at` rows exist and append-only tables reject
  destructive writes (covered via the 002 trigger suite + the retention invariant test fixtures). (RET)

## Phase 3 — Domain (pure)
- [x] T020 [domain] `domain/retention-policy.ts` — `RetentionClass` type; `PurgeableTable` interface;
  `PURGEABLE_TABLES` (leaf→root, per-class windows: media 30d, authoring 90d, profile 180d, identity
  180d, tenant 365d); `APPEND_ONLY_TABLES = ['audit_log','consent_record']`; pure `purgeCutoff(now,
  windowDays)` and `isPurgeEligible(deletedAt, now, windowDays)`. (RET)
- [x] T021 [test] Unit: `purgeCutoff`/`isPurgeEligible` boundary cases (older-than vs inside-window vs
  not-soft-deleted); `APPEND_ONLY_TABLES` disjoint from `PURGEABLE_TABLES`. (RET)

## Phase 4 — Application (use cases)
- [x] T030 [app] `RetentionService.runPurge(actor)` — super_admin gate (else `ForbiddenError`); iterate
  `PURGEABLE_TABLES`, skip any append-only table, compute cutoff per window, batched purge, sum total,
  audit `retention.purged` with per-class breakdown. Clock injected. (RET)
- [x] T031 [test] Unit: non-super_admin → `ForbiddenError`; clock injected so cutoff is deterministic;
  per-class results aggregate to the total. (RET)
- [x] T032 [app] `RetentionService.offboardTenant(actor, tenantId)` — super_admin gate; build per-table
  `COUNT(*)` manifest across all owned tables (purgeable + append-only), soft-delete the org root
  (`deletedAt` set where null), audit `tenant.offboarded` with the manifest. (RET)
- [x] T033 [test] Integration: manifest covers every owned table; org root soft-deleted (idempotent —
  second call no-ops the already-deleted root); non-admin → `ForbiddenError`. (RET)
- [x] T034 [app] `RetentionService.policyView(actor)` — administrator gate (`canManageMembers`); returns
  `{ purgeable, neverPurged }` windows view for the admin compliance surface. (RET)
- [x] T035 [test] Unit: non-administrator → `ForbiddenError`; returns the full window set + never-purged
  list. (RET)

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `purgeTable(table, cutoff)` — batched `DELETE FROM "<table>" WHERE id IN (SELECT id …
  WHERE deleted_at < $1 ORDER BY deleted_at LIMIT 500 FOR UPDATE SKIP LOCKED)` loop via
  `$executeRawUnsafe` on `getClient('primary')`; table from the fixed allow-list (never user input);
  loop until a short batch; return rows removed. (RET)
- [x] T041 [test] Integration against local Postgres: only tombstones older than the class window are
  removed; fresh + live rows survive; concurrent/overlapping runs dispose each candidate at most once
  (SKIP LOCKED). (RET — covered by `retention.invariant.test.ts` RETENTION WINDOW case)
- [x] T042 [infra] Manifest query — `$queryRawUnsafe` `COUNT(*)::bigint` per owned table keyed by
  `tenant_id` (org root by `id`); coerce `bigint`→`number`. (RET)

## Phase 6 — Presentation
- [x] T050 [api] `RetentionController` (`@Controller({ path: 'retention', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`): `GET /policy`, `POST /purge`, `POST /offboard/:tenantId`; `@CurrentUser()`
  principal; `@ApiTags('retention')`; OpenAPI regenerated → `@repo/api-client`. (RET)
- [x] T051 [test] Contract/e2e: 403 on non-admin purge/offboarding; policy view shape; offboarding
  returns `{ tenantId, manifest }`. (RET — boot-verified; authz covered by invariant suite)

## Phase 7 — Wire & cross-module
- [x] T060 [wire] `RetentionModule` imports `AuthModule`, declares `RetentionController`, provides +
  exports `RetentionService`; registered in the API app module. Admin Retention page (feature 031)
  consumes `GET /v1/retention/policy`. (RET)

## Safety invariants (Art. II/VI/IX — must be in `test:invariants:gate`)
- [x] INV-1 **RETENTION WINDOW:** a purge removes only soft-deleted rows whose tombstone is older than
  the class window; rows inside the window and not-soft-deleted rows survive.
  (`retention.invariant.test.ts`)
- [x] INV-2 **APPEND-ONLY NEVER PURGED:** `audit_log`/`consent_record` are excluded from every purge
  plan and survive even when far past any window — erasure/retention coexist with the tamper-evident
  trail. (`retention.invariant.test.ts`)
- [x] INV-3 **AUTHZ:** only a platform administrator (`super_admin`) may run a purge (and offboarding);
  any lesser role is rejected with `ForbiddenError`. (`retention.invariant.test.ts`)
