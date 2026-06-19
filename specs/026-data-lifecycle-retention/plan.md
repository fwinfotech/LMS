# Implementation Plan: Data Lifecycle & Retention

**Feature ID:** `026-data-lifecycle-retention`
**Inputs:** `speckit-prompts/026-data-lifecycle-retention/plan.md` · spec: `specs/026-data-lifecycle-retention/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 for the admin retention surface.
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (Clock, AuditRecordPort, ForbiddenError), `@repo/database` (shared client);
  reuses feature 008 `PolicyService` + `JwtAuthGuard`/`CurrentUser` and feature 025 `PrismaAuditAdapter`;
  background cadence via the feature-003 scheduler/missed-tick primitive. Frontend: TanStack Query v5,
  React Router v7, `@repo/api-client`, `@repo/ui-web`, `@repo/design-tokens`.
- **Storage:** PostgreSQL. No new tables — the policy is declared as code-level data
  (`domain/retention-policy.ts`: `PURGEABLE_TABLES`, `APPEND_ONLY_TABLES`, `purgeCutoff`,
  `isPurgeEligible`) over the existing feature-002 `deleted_at` soft-delete convention. Raw SQL for
  `FOR UPDATE SKIP LOCKED` batched candidate picking + hard delete (`$executeRawUnsafe`) and for the
  per-table offboarding row-count manifest (`$queryRawUnsafe`); append-only `audit_log`/`consent_record`
  protected by the 002 triggers.
- **Testing:** Vitest — unit (window evaluation `purgeCutoff`/`isPurgeEligible`, authz gating),
  integration (batched `SKIP LOCKED` purge against local Postgres, offboarding manifest + root
  soft-delete), invariant (`retention.invariant.test.ts` in `test:invariants:gate`): retention-window
  respected, append-only never purged + survives, non-admin denied.
- **Target Platform:** api (controller + service; purge also invocable by the scheduler worker tick);
  admin SPA for the retention/compliance policy view.
- **Project Type:** SpecKit "Web application" structure (`apps/api` backend; `apps/admin` frontend) —
  the 4-app monorepo extension applies only to the admin surface; no mobile dir in this feature.
- **Performance Goals:** purge runs in bounded batches of 500 rows per table with `SKIP LOCKED` so it
  never long-locks and scales horizontally; 0 request-path impact when run off-peak; offboarding export
  produced well within 7 days; admin policy reads p95 < 200 ms.
- **Constraints:** tenant isolation (IV) — offboarding scopes by `tenant_id` (org root by `id`);
  append-only audit + consent (II/IX) is the hard invariant disposal must preserve; typed errors
  (403 forbidden on non-admin purge/offboarding/policy); `/v1`; disposal is exactly-once-effective via
  `SKIP LOCKED` (VII); sensitive actions audited (`retention.purged`, `tenant.offboarded`).
- **Scale/Scope:** retention/offboarding are low-volume, irreversible control operations; the disposal
  sweep can touch large volumes of expired rows across eight tables and runs in bounded, resumable
  batches without blocking the API.

## Constitution Check

- [x] Gate 1 (pre-research): no violations. The one unavoidable tension (Art. VI right-to-erasure vs
  Art. II/IX append-only audit/consent) is resolved — not deviated — by structurally excluding
  append-only stores from every disposal plan and delegating personal-data erasure to feature 009's
  crypto-shred + pseudonymize primitive, which preserves audit rows.
- [x] Gate 2 (post-design): re-checked. IV tenant isolation on offboarding/manifest; V resource-scoped
  authz (platform-admin for purge/offboarding, administrator for policy view); IX raw SQL confined to
  an allow-listed table set (never user input); XII domain holds the policy as pure data + the
  never-purge guard; X typed errors; II/IX audit preserved and lifecycle actions hash-chained. No new
  deviations.

## Design notes

- **data-model.md:** No new persisted entities. Domain data: `PurgeableTable` (table, dataClass,
  windowDays) list ordered leaf→root to respect FKs; `APPEND_ONLY_TABLES` exclusion set; `RetentionClass`
  value type (`tenant | identity | profile | media | authoring`); pure functions `purgeCutoff(now,
  windowDays)` and `isPurgeEligible(deletedAt, now, windowDays)`. Reuses the feature-002 `deleted_at`
  column on `media_asset`, `course`, `lesson`, `assessment`, `user_profile`, `accounts`, `departments`,
  `tenants`. Invariants: soft-removed-is-hidden-but-recoverable, dispose-at-most-once (SKIP LOCKED),
  never-dispose-compliance-retained (append-only excluded in code + DB triggers), window-respected.
  *(inferred)* Outbox lifecycle events are not emitted by this module today — disposal/offboarding are
  recorded through the audit port; an event-emitting follow-up is documented.
- **contracts/:** REST routes under `/v1` (see `contracts/routes.md`): `GET /v1/retention/policy`,
  `POST /v1/retention/purge`, `POST /v1/retention/offboard/{tenantId}`. Typed errors: 403 forbidden
  (non-admin). All JWT-guarded. `@ApiTags('retention')`; regenerate `@repo/api-client`.
- **application:** `RetentionService` orchestrates three use cases — `runPurge` (super_admin only;
  iterate `PURGEABLE_TABLES`, skip append-only, compute cutoff, batched purge, audit
  `retention.purged`), `offboardTenant` (super_admin only; build per-table manifest, soft-delete org
  root, audit `tenant.offboarded`), `policyView` (administrator only; return windows + never-purged
  set). The service depends on `PolicyService`, `Clock`, `AuditRecordPort` — no HTTP in the methods; raw
  SQL is the deliberate IX-sanctioned exception for the locking/bulk path.
- **infrastructure:** Reuses `@repo/database` `getClient('primary')`; `$executeRawUnsafe` for the
  `DELETE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)` batch loop (500/batch, loops until a short
  batch); `$queryRawUnsafe` `COUNT(*)` per owned table for the manifest. Append-only protection layered:
  code skip + 002 DB triggers. *(inferred)* Standalone BullMQ purge/export/erasure queues described in
  the source plan were consolidated into the synchronous service + the shared scheduler tick rather than
  three dedicated queues.
- **presentation:** `RetentionController` (`@Controller({ path: 'retention', version: '1' })`,
  `@UseGuards(JwtAuthGuard)`) — three thin endpoints delegating to the service, `@CurrentUser()`
  principal carries role + tenant for the authz gate.
- **frontend:** `apps/admin` Retention page renders the policy view (per-class windows + never-purged
  stores) over TanStack Query + `@repo/api-client`, design-system, i18n, light/dark, reduced-motion;
  built in feature 031.
- **observability:** `retention.purged` audit metadata carries total + per-class counts; `tenant.offboarded`
  carries the manifest; log fields data-class/table/affected-count/tenant-ref (never personal data).
- **quickstart.md:** run api, soft-delete a record and watch it vanish, advance the clock past its
  window, trigger `POST /v1/retention/purge` and watch it disposed at-most-once while audit rows survive,
  then `POST /v1/retention/offboard/{tenantId}` to produce the manifest and soft-delete the org root.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Policy declared as code-level data, not a `retention_policy` table | Windows are platform defaults that change with releases, not per-request; encoding them as a single typed source of truth keeps the never-purge guard and FK-safe ordering verifiable in tests with no migration | A DB-backed editable policy table adds surface area and a config-drift risk for a set of values that are effectively constants today; deferred until per-tenant override is required |
| Raw SQL (`$executeRawUnsafe`/`$queryRawUnsafe`) for purge + manifest | Art. IX explicitly sanctions raw SQL for locking/bulk paths; `FOR UPDATE SKIP LOCKED` and batched bulk delete are not expressible through the ORM | ORM-level delete would long-lock and cannot skip locked rows, breaking exactly-once-effective concurrent runs. Table names come from a fixed allow-list, never user input |
| Synchronous service + shared scheduler tick instead of three dedicated BullMQ queues | Purge/offboarding are low-volume control operations; the batched `SKIP LOCKED` loop is already resumable and idempotent, so a dedicated queue per concern was unnecessary at this volume | Per-concern queues add operational overhead with no correctness gain here; documented as a follow-up if volumes grow or async export packaging is added |
| Subject-level erasure not re-implemented here | Feature 009 already owns crypto-shred + pseudonymize; re-implementing would create two divergent erasure paths (the exact conflict FR-010 forbids) | This module instead guarantees the append-only stores 009 must preserve are never purged — the two paths converge on one technique |
