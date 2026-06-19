# Tasks: Entitlement Guard (Fail-Closed for Paid Content)

**Feature ID:** `035-entitlement-guard` · plan: `specs/035-entitlement-guard/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order.

## Phase 1 — Setup
- [ ] T001 [setup] Create `apps/api/src/modules/entitlement` with `domain/`, `application/`,
  `infrastructure/` folders and `entitlement.tokens.ts` (`COURSE_ACCESS_REQUIREMENT`, `PROVIDER_PROBE`,
  `FALLBACK_GRANT_SIGNAL`, `FALLBACK_GRANT_COUNTER`); no presentation folder (internal guard, no routes). [AUTHZ]

## Phase 2 — Schema & data model
- [ ] T010 [schema] Add `accessRequirement String @default("free") @map("access_requirement")` to the
  existing `Course` Prisma model in `packages/database/prisma/schema.prisma` (free | paid, NOT NULL,
  owned by 011); generate the migration in `packages/database/prisma/migrations` (column add with
  `DEFAULT 'free'`, no backfill, no new index). [AUTHZ]
- [ ] T011 [test] Schema/migration test in `packages/database` (or
  `apps/api/src/modules/entitlement/entitlement.integration.test.ts`): a freshly created course defaults
  to `access_requirement = 'free'`; the column is non-null; existing courses read back `free`. [AUTHZ]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects + decision object in
  `apps/api/src/modules/entitlement/domain/entitlement-decision.ts`: `AccessRequirement` (`'free' | 'paid'`,
  default `'free'`, unknown value coerced to `'paid'` fail-closed), `FallbackPolicy` (`'allow' | 'deny'`),
  `EntitlementSource` (`'provider' | 'fallback'`), `EntitlementReason` (`'entitlement_unavailable'`), and the
  `EntitlementDecision { allowed; source; reason? }` interface. [AUTHZ]
- [ ] T021 [test] Unit test `apps/api/src/modules/entitlement/domain/entitlement-decision.test.ts`:
  `EntitlementDecision` reason is set only when `allowed === false`; unknown `AccessRequirement` parses to
  `'paid'` (fail-closed). [AUTHZ]
- [ ] T022 [domain] [P] Pure rule `resolveFallback(nodeEnv, override?)` in
  `apps/api/src/modules/entitlement/domain/resolve-fallback.ts` returning
  `override ?? (nodeEnv === 'production' ? 'deny' : 'allow')`. [AUTHZ]
- [ ] T023 [test] [P] Unit truth-table test
  `apps/api/src/modules/entitlement/domain/resolve-fallback.test.ts`: prod→deny, non-prod→allow, override
  wins in both directions (allow in prod, deny in dev). [AUTHZ]
- [ ] T024 [domain] [P] Typed error `EntitlementUnavailableError extends ForbiddenError` (kind `forbidden`,
  stable code `ENTITLEMENT_UNAVAILABLE`) in
  `apps/api/src/modules/entitlement/domain/entitlement.errors.ts`. [AUTHZ]
- [ ] T025 [test] [P] Unit test `apps/api/src/modules/entitlement/domain/entitlement.errors.test.ts`:
  `EntitlementUnavailableError` carries code `ENTITLEMENT_UNAVAILABLE` and kind `forbidden`, distinct from
  `EnrollForbiddenError` (`FORBIDDEN`) and `CourseNotEnrollableError` (`NOT_FOUND`). [AUTHZ]
- [ ] T026 [domain] [P] Internal ports in `apps/api/src/modules/entitlement/domain/ports.ts`:
  `CourseAccessRequirementPort.accessRequirement(tenantId, courseId): Promise<'free' | 'paid'>`,
  `ProviderProbe.hasProvider(): boolean` + `isAllowed(tenantId, accountId, resource)`,
  `FallbackGrantSignalPort.emitGrant({ tenantId, accountId, courseId, accessRequirement: 'paid' }): void`,
  and `FallbackGrantCounter.increment(): void` / `count(): number`. [AUTHZ]
- [ ] T027 [test] [P] Unit test
  `apps/api/src/modules/entitlement/domain/ports.test.ts`: port type contracts compile and fakes satisfy
  the interfaces (counter increment/count round-trips). [AUTHZ]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `EntitlementGuard implements EntitlementPort` in
  `apps/api/src/modules/entitlement/application/entitlement.guard.ts`: `isAllowed(tenantId, accountId,
  resource)` reads `CourseAccessRequirementPort`; `free` ⇒ allow; else if `ProviderProbe.hasProvider()` ⇒
  defer entirely to `probe.isAllowed(...)` (no fallback); else apply `resolveFallback(nodeEnv,
  ENTITLEMENT_FALLBACK_POLICY)` — `allow` ⇒ `signal.emitGrant(...)` + counter increment then `true`;
  `deny` ⇒ throw `EntitlementUnavailableError`. Builds the internal `EntitlementDecision` to drive the
  signal; returns boolean at the port surface. `AppConfigService` (nodeEnv + override) injected, no
  HTTP/SQL/Redis. [AUTHZ]
- [ ] T031 [test] Use-case unit test
  `apps/api/src/modules/entitlement/application/entitlement.guard.test.ts` with fakes: free→allow (both
  modes, provider present or not, zero signals); paid + no provider + deny→throws
  `EntitlementUnavailableError`, zero grant signals; paid + no provider + allow→true and exactly one
  `emitGrant` + counter +1; paid + provider present→defers to probe, zero fallback signals regardless of
  answer. [AUTHZ]

## Phase 5 — Infrastructure (adapters)
- [ ] T040 [infra] `PrismaCourseAccessRequirement implements CourseAccessRequirementPort` in
  `apps/api/src/modules/entitlement/infrastructure/prisma-course-access-requirement.ts`: tenant-scoped read
  `where: { id: courseId, tenantId, deletedAt: null }` returning `course.accessRequirement`; a course not
  visible in this tenant resolves fail-closed as `'paid'`; unknown stored value coerced to `'paid'`. [AUTHZ]
- [ ] T041 [test] Integration test against local Postgres in
  `apps/api/src/modules/entitlement/entitlement.integration.test.ts`: returns `'paid'`/`'free'` for the
  tenant's course; a `paid` course in another org reads as not-this-tenant (fail-closed `'paid'`, never the
  raw row). [AUTHZ]
- [ ] T042 [infra] [P] `RegistryProviderProbe implements ProviderProbe` in
  `apps/api/src/modules/entitlement/infrastructure/registry-provider-probe.ts`: backed by the 008
  `EntitlementRegistry` — `hasProvider()` returns whether a real resolver was registered (additive
  `hasProvider()` accessor on the registry), `isAllowed(...)` delegates to `registry.isAllowed(...)`; never
  imports billing (Art. XII). [AUTHZ]
- [ ] T043 [test] [P] Integration test
  `apps/api/src/modules/entitlement/registry-provider-probe.integration.test.ts`: with no resolver
  registered `hasProvider()` is `false`; after `registry.register(...)` (as 029 does) it is `true` and
  `isAllowed` returns the resolver's answer. [AUTHZ]
- [ ] T044 [infra] [P] `PinoFallbackGrantSignal implements FallbackGrantSignalPort` +
  injectable `InProcessFallbackGrantCounter implements FallbackGrantCounter` in
  `apps/api/src/modules/entitlement/infrastructure/pino-fallback-grant-signal.ts`: a `warn`-level
  structured log `event: 'entitlement.fallback_grant'` with `{ tenantId, courseId, accountId,
  accessRequirement: 'paid', correlationId }` (ids only, no PII) that increments the counter exactly once
  per emit. [AUTHZ]
- [ ] T045 [test] [P] Integration/contract test
  `apps/api/src/modules/entitlement/fallback-grant-signal.test.ts`: `emitGrant` writes exactly one `warn`
  log with `event=entitlement.fallback_grant` and no PII fields, and increments the counter by exactly one
  (powers SC-003). [AUTHZ]
- [ ] T046 [infra] Re-code 015's enrollment refusal: change `EnrollmentsService`'s post-`isAllowed`
  boundary (`apps/api/src/modules/enrollments/application/enrollments.service.ts`) so a denied paid
  entitlement surfaces `EntitlementUnavailableError` (code `ENTITLEMENT_UNAVAILABLE`) instead of the
  generic `EntitlementDeniedError`/`FORBIDDEN`; deny path now propagates the guard's throw, no call-site
  signature change. [AUTHZ]
- [ ] T047 [test] Integration test
  `apps/api/src/modules/enrollments/enrollments.integration.test.ts` (extend): enrolling in a `paid` course
  with no provider in deny mode yields `403` `ENTITLEMENT_UNAVAILABLE`; a `free` course and allow mode
  enroll `201`/`200` as before. [AUTHZ]

## Phase 6 — Presentation
- [ ] T050 [api] Map `EntitlementUnavailableError → 403` / code `ENTITLEMENT_UNAVAILABLE` via the existing
  `domain-error.mapper` (kind `forbidden`) so the localized message + correlation id come for free
  (`apps/api/src/common/errors/domain-error.mapper.ts` or equivalent); add the localized message key
  ("This course isn't available to purchase yet.") at the i18n boundary; regenerate `@repo/api-client` so
  the new code is in the typed error union for `POST /v1/courses/{courseId}/enrollments` (no route shape
  change). No new controller. [AUTHZ]
- [ ] T051 [test] Contract coverage via the shared OpenAPI emit + an integration assertion that the enroll
  403 body carries `{ error: { code: 'ENTITLEMENT_UNAVAILABLE', message, correlationId } }`, distinct from
  `NOT_FOUND` and `FORBIDDEN` (SC-005). [AUTHZ]

## Phase 7 — Wire & cross-module
- [ ] T060 [wire] `EntitlementModule` in `apps/api/src/modules/entitlement/entitlement.module.ts`: imports
  `AuthModule` (008 `EntitlementRegistry`) + the courses/database access, provides `EntitlementGuard` and
  binds `COURSE_ACCESS_REQUIREMENT → PrismaCourseAccessRequirement`, `PROVIDER_PROBE →
  RegistryProviderProbe`, `FALLBACK_GRANT_SIGNAL → PinoFallbackGrantSignal`, `FALLBACK_GRANT_COUNTER →
  InProcessFallbackGrantCounter`; **rebind** 008's `ENTITLEMENT` token from `DefaultEntitlementAdapter` to
  `EntitlementGuard` so both `EnrollmentsService` (015) and content-access consult one decision point
  unchanged (FR-001/FR-006); export `EntitlementGuard`. [AUTHZ]
- [ ] T061 [wire] Add `ENTITLEMENT_FALLBACK_POLICY` (`'allow' | 'deny'`, optional) to the zod `envSchema`
  and expose it via `AppConfigService` (`apps/api/src/config`); register `EntitlementModule` in
  `AppModule`. [AUTHZ]
- [ ] T062 [wire] Wire the course-content access consumer (course/lesson read gating) to call the rebound
  `ENTITLEMENT` port with `(tenantId, accountId, courseId)` from the principal, so content access flows
  through the same guard as enrollment (FR-001, D7). [AUTHZ]

## Phase 8 — (no frontend in this slice)
- No UI work. The deny-mode `403` envelope (stable code `ENTITLEMENT_UNAVAILABLE` + localized message) is
  consumed later by 029/030 learner/checkout surfaces; no screen is built here.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 FREE-NEVER-CONSTRAINED: for `accessRequirement === 'free'` the decision is `allow` in both
  fallback modes and regardless of provider presence; no signal is ever emitted for a free resource
  (`entitlement.invariant.test.ts`). [AUTHZ]
- [ ] INV-2 DENY-NEVER-SILENTLY-ALLOWS: with no provider and `FallbackPolicy = 'deny'`, a `paid` resource
  always yields a refusal (`EntitlementUnavailableError`, never `allowed`).
- [ ] INV-3 PROVIDER-SUPPRESSES-FALLBACK: when the 008 `EntitlementRegistry` has a registered resolver the
  guard defers entirely; zero fallback-grant signals and zero counter increments occur (SC-002).
- [ ] INV-4 EXACTLY-ONE-SIGNAL-PER-GRANT: when (and only when) the fallback grants a `paid` resource,
  exactly one `entitlement.fallback_grant` signal fires and the counter increments by one; deny refusals
  and provider-backed decisions emit none (SC-003).
- [ ] INV-5 TENANT-ISOLATION: every decision is tenant-scoped; a `paid` course in another org is
  not-found-for-this-tenant and is never granted to an org-A principal (Art. IV, SC-004).
- [ ] INV-6 DISTINCT-REFUSAL-CODE: a deny-mode refusal carries the stable code `ENTITLEMENT_UNAVAILABLE`,
  distinguishable from not-enrolled (`404 NOT_FOUND`) and not-authorized (`403 FORBIDDEN`) (SC-005).
