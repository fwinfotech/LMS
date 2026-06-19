# Implementation Plan: Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations`
**Inputs:** `speckit-prompts/006-tenancy-organizations/plan.md` · spec: `specs/006-tenancy-organizations/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build the NestJS `tenants` module — the multi-tenancy backbone every later feature scopes against: a
`Tenant` (organization) aggregate with handle, branding, departments/sub-units, and tenant-level policy
settings; an explicit tenant-context mechanism in the application layer (never inferred from the DB
alone, Art. IV); tenant-aware Prisma models/indexes; and admin tenant + department + policy management.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 + Vite for the admin SPA screens.
- **Primary Dependencies:** NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis (shared provider from 001;
  handle uniqueness coordination + per-tenant fair-use surface), @nestjs/swagger (OpenAPI 3.1 →
  `@repo/api-client`), `@repo/shared-kernel` (AggregateRoot, ValueObject, Result/Either, DomainEvent
  base, typed-error taxonomy, pagination helpers); admin UI via TanStack Query v5 + React Router v7 +
  `@repo/ui-web` + `@repo/design-tokens`.
- **Storage:** PostgreSQL — models `Tenant` (organization + inline branding), `Department`,
  `OrganizationPolicySetting`; tenant-aware composite indexes (`@@index([tenantId, parentId])`),
  globally-unique handle (`slug @unique`); soft-delete via `deletedAt`. Raw SQL not required — flat
  per-tenant queries with a parent link cover the department tree and child-count check.
- **Testing:** Vitest — unit (Tenant aggregate, Handle VO, policy-bounds rules), integration
  (tenant-scoped Prisma repos, handle-uniqueness, department-delete-when-nonempty, policy-catalog,
  outbox write), invariant (no cross-tenant read/write).
- **Target Platform:** api (`apps/api`) + admin SPA (`apps/admin`); no worker queue, no mobile dir for
  this slice.
- **Project Type:** SpecKit "Web application (frontend + backend)" — backend
  `apps/api/src/modules/tenants` plus a reusable tenant-context primitive in `apps/api/src/common/tenant`;
  frontend limited to `apps/admin` (Organizations list; full admin UX lands in 031).
- **Performance Goals:** tenant profile / department-tree reads p95 < 200ms for orgs up to 50
  departments; create/update tenant or department p95 < 400ms; tenant-context resolution adds < 5ms per
  request.
- **Constraints:** tenant isolation (IV) — explicit tenant context in the application layer, every
  tenant-owned query filtered by tenant, zero cross-tenant path; append-only hash-chained admin audit on
  all org/branding/structure/status/policy mutations (II/IX) via the `@Audit(...)` decorator; pagination
  + `/v1` (X); per-tenant fair-use via the shared 001 rate-limit primitive (IV).
- **Scale/Scope:** thousands of organizations; up to ~50 departments and a small bounded policy set per
  org; read-heavy (every later feature resolves tenant context on each request).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. IV (explicit `X-Org-Id` tenant context + tenant-aware
  indexes + no cross-tenant path), XII (domain/application/infrastructure/presentation layers, domain
  free of NestJS/Prisma), III (TenantService is pure orchestration over ports), X (typed errors,
  pagination, `/v1`), XI (OpenAPI-first), XVII (strict TS), XVIII (ValidationPipe DTOs), II/IX
  (append-only audit), XIII (correlation/tenant log fields), XX (test plan incl. no-cross-tenant
  invariant).
- [x] Gate 2 (post-design): re-checked — see Complexity Tracking for accepted deviations.

## Design notes

- **data-model.md:** `Tenant` aggregate (id, displayName, `Handle` VO unique platform-wide, contact,
  status active/suspended/archived with `archived` terminal, default locale/timezone) + inline
  `Branding` value bundle (logoUrl, primary, accent); `Department` entity (name, optional parentId)
  with the invariant "cannot delete while child sub-units exist"; `OrganizationPolicySetting` (key,
  value bounded by `POLICY_CATALOG`). Invariant: every tenant-scoped row carries `tenant_id`. Events:
  `OrganizationCreated`, `OrganizationStatusChanged` via the outbox. Prisma models with tenant-aware
  composite index + unique handle; soft-delete `deletedAt`.
- **contracts/:** REST routes in OpenAPI 3.1 — `GET/PATCH /v1/organizations/{id}`,
  `PATCH /v1/organizations/{id}/branding`, `GET/POST/DELETE /v1/organizations/{id}/departments[/{deptId}]`,
  `GET /v1/organizations/{id}/policies` + `PUT /v1/organizations/{id}/policies/{key}`, platform-admin
  `GET/POST /v1/organizations` + `POST /v1/organizations/{id}/suspend|archive`. Typed errors: 403
  cross-tenant/unauthorized, 409 handle-taken / non-empty-department delete / invalid status transition,
  422 policy-value-out-of-bounds / handle-format. Regenerate `@repo/api-client`.
- **application:** `TenantService` use cases `createOrganization`, `getOrganization`, `listOrganizations`,
  `updateProfile`, `updateBranding`, `changeStatus`, `createDepartment`, `listDepartments`,
  `removeDepartment`, `getPolicies`, `setPolicy`. Clock + IdGenerator injected; transactional write per
  mutation; events emitted via outbox in the create/save path. `POLICY_CATALOG` + `validatePolicy`
  bound values.
- **infrastructure:** Prisma repos implementing domain ports (`TenantRepository`,
  `DepartmentRepository`, `PolicyRepository`); every tenant-owned read/write carries `tenantId` and
  filters `deletedAt: null`; aggregate domain events drained into the outbox inside the write
  transaction.
- **presentation:** thin `OrganizationsController`; validated request DTOs; `@Audit('...')` decorator on
  every mutating path; pagination via `PageQueryDto` + `normalizePageParams`. Tenant context is resolved
  by the shared `tenantContextMiddleware` (`X-Org-Id` → request context) and exposed via
  `@CurrentTenantId()`.
- **frontend:** `apps/admin` Organizations list page over `@repo/api-client` / authed transport (full
  profile/branding/departments/policies admin UX deferred to 031).
- **observability:** correlation id + `tenant_id` on request context; audit writes carry actor + action;
  never log secrets/PII.
- **quickstart.md:** seed two demo organizations, create a department in each, prove a cross-tenant read
  is denied, update branding scoped to one org, run the no-cross-tenant invariant test.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Branding stored inline on `Tenant` (not a separate `Branding` table/aggregate) | Branding is a small fixed value bundle owned 1:1 by the tenant; inline columns keep reads single-row and avoid a join on the hottest path. | A separate `Branding` entity adds a table + join with no independent lifecycle. |
| `OrganizationMembership` model not created in this slice | Actor↔org capacity is owned by the authorization feature (008); modeling it here would pre-empt that design. | Defining membership now risks divergence from the 008 RBAC model. |
| Per-tenant fair-use uses the shared 001 rate-limit primitive, not a dedicated token bucket | Reuses delivered infrastructure; sufficient for current scale. | A bespoke per-tenant token bucket is unjustified before measured contention (documented follow-up). |
| Department `rename` and `move` are not distinct endpoints | Build shipped create + remove + parent link; non-empty-delete guard is the load-bearing invariant. | Adding rename/move endpoints with no consumer would be speculative; deferred to admin UX 031. |
| `verbatimModuleSyntax` + `exactOptionalPropertyTypes` off in `apps/**` | NestJS DI relies on emitted decorator metadata / type imports. | Inherited bootstrap deviation (recorded in 001); keeping them on breaks DI metadata. |
