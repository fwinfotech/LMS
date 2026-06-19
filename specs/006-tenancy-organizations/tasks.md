# Tasks: Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations` · plan: `specs/006-tenancy-organizations/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Scaffold `apps/api/src/modules/tenants` with `domain/`, `application/`,
  `infrastructure/`, `presentation/`; add `tenancy.module.ts` + `tenants.tokens.ts`
  (`TENANT_REPOSITORY`, `DEPARTMENT_REPOSITORY`, `POLICY_REPOSITORY`).

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma models `Tenant` (globally-unique `slug` handle, status, locale/timezone,
  inline branding columns, `deletedAt`), `Department` (`tenantId`, optional `parentId`,
  `@@index([tenantId, parentId])`, `deletedAt`), `OrganizationPolicySetting`
  (`@@unique([tenantId, key])`); update test-harness TRUNCATE list.
- [x] T011 [test] Integration: handle-uniqueness, tenant-scoped department reads, policy-row uniqueness
  exercised in `tenancy.integration.test.ts`.

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Tenant` aggregate (create/updateProfile/updateBranding/changeStatus with
  `archived` terminal; emits `OrganizationCreated` / `OrganizationStatusChanged`); `Handle` VO
  (`/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/`, normalize+validate); `Department` snapshot type +
  `makeDepartment`; error taxonomy `HandleTakenError` (409), `OrganizationNotFoundError` (404),
  `DepartmentNotEmptyError` (409), `PolicyOutOfBoundsError` (422); `ports.ts` repository interfaces.
- [x] T021 [test] Domain unit (`domain/tenant.test.ts`): Handle normalize/validate; emits
  `OrganizationCreated`; status transitions (archived terminal); profile + branding updates.

## Phase 4 — Application (use cases)
- [x] T030 [app] `TenantService` orchestrating ports (Clock + IdGenerator injected): createOrganization
  (handle-uniqueness check before create), get/list (paginated), updateProfile, updateBranding,
  changeStatus, createDepartment (parent-exists check), listDepartments, removeDepartment (non-empty
  guard), getPolicies (defaults merged), setPolicy (catalog-bounded). `policy-catalog.ts`
  (`POLICY_CATALOG`, `validatePolicy`, `defaultPolicies`); `dto.ts` view/input types.
- [x] T031 [test] Use-case behavior covered via domain unit + integration (clock/ids injected as test
  doubles in the invariant + integration suites).

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] `prisma-tenancy.repository.ts`: `PrismaTenantRepository` (findById/findByHandle filter
  `deletedAt: null`; create/save drain `tenant.pullEvents()` into the outbox in-transaction),
  `PrismaDepartmentRepository` (listByTenant/findById tenant-scoped + `deletedAt: null`; childCount;
  softDelete), `PrismaPolicyRepository` (getAll/set upsert on `(tenantId, key)`).
- [x] T041 [test] Integration against local Postgres (`tenancy.integration.test.ts`): create + handle
  uniqueness; outbox event recorded on creation; department manage + non-empty-delete block; policy
  catalog validation.

## Phase 6 — Presentation
- [x] T050 [api] `OrganizationsController` (`@Controller({ path: 'organizations', version: '1' })`): create
  (`@Audit('organization.created')`), list (paginated), suspend/archive (`@Audit`), get, profile patch,
  branding patch, department list/create/delete, policies get + per-key put — each mutating route carries
  `@Audit(...)`; validated DTOs in `organizations.dto.ts`; OpenAPI tag `organizations`; regenerate
  `@repo/api-client`.
- [x] T051 [test] Contract/e2e: routes verified live over HTTP (`/v1/health`, POST/GET
  `/v1/organizations`, policies) during boot verification.

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `TenancyModule` (binds the three repository ports + `TenantService`); expose
  the reusable tenant-context primitive in `common/tenant/tenant-context.ts`
  (`tenantContextMiddleware` resolving `X-Org-Id` → request context, `@CurrentTenantId()`,
  `TENANT_HEADER`) consumed by every later tenant-scoped feature.

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 No cross-organization read or write: a department created under org A is invisible
  (`findById` → null, `childCount` → 0) under org B's tenant context, and each org's department list
  contains only its own rows (`no-cross-tenant.invariant.test.ts`). 5 invariant assertions across this
  file (per build-progress: invariants 5/5).
