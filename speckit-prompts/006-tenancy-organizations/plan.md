Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking).

Build the NestJS `tenants` module — the multi-tenancy backbone every later feature scopes against:
a `Tenant` (organization) aggregate with `TenantId`, branding, departments/sub-units, and tenant-level
policy settings; an explicit tenant-context mechanism in the application layer (never inferred from the
DB alone, Art. IV); a tenant-scoped repository guard that forces every tenant-owned query to filter by
tenant; tenant-aware Prisma models/indexes; and admin tenant + department + policy CRUD screens.

Constitution Check (Gate 1 — before Phase 0): Confirm IV (explicit tenant context + tenant-aware
indexes + no cross-tenant path), XII (tenants organized as domain/application/infrastructure/presentation
with inward deps; domain free of NestJS/Prisma), III (use cases pure), X (typed errors, pagination,
/v1, Idempotency-Key on create), XI (OpenAPI-first), XVII (strict TS), XVIII (ValidationPipe), II/IX
(append-only admin audit), XIII (observability), XX (test plan incl. the no-cross-tenant invariant).
Re-run this identical check at Gate 2 (after Phase 1 design); log deviations in Complexity Tracking.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); React 19 + Vite for the admin SPA screens.
- Primary Dependencies: NestJS 11, Prisma 7 (@prisma/adapter-pg), Redis (single shared provider; handle
  uniqueness coordination + per-tenant fair-use token buckets), @nestjs/swagger (OpenAPI 3.1 →
  @repo/api-client), @repo/shared-kernel (base VOs, Result/Either, domain-event base, guard/decorator
  lib); admin UI via TanStack Query v5 + React Router v7 + @repo/ui-web + @repo/design-tokens.
- Storage: PostgreSQL — models `Organization`, `Branding`, `Department`, `OrganizationPolicySetting`,
  `OrganizationMembership`; tenant-aware composite indexes; raw SQL only for the recursive
  department-tree / member-count checks if a flat query is insufficient.
- Testing: Vitest — unit (Tenant/Department aggregates, TenantId VO, policy-bounds rules, tenant-scope
  guard), integration (tenant-scoped repos, handle-uniqueness, department-delete-when-nonempty, audit
  write), contract (OpenAPI + generated client), invariant (no cross-tenant read/write).
- Target Platform: api (apps/api) + admin SPA (apps/admin); no worker queue, no mobile dir.
- Project Type: SpecKit "Web application (frontend + backend)" — backend `apps/api/src/modules/tenants`
  with the 4-app monorepo extension limited to apps/admin (no apps/web or apps/mobile work here).
- Performance Goals: tenant profile / department-tree reads p95 < 200ms for orgs up to 50 departments;
  create/update tenant or department p95 < 400ms; tenant-context resolution adds < 5ms per request.
- Constraints: tenant isolation (IV) — explicit tenant context in the application layer, every
  tenant-owned query filtered by tenant, zero cross-tenant path; append-only hash-chained admin audit
  on all org/branding/structure/status/policy mutations (II/IX); Idempotency-Key on create-org and
  create-department POSTs (X); pagination/filter/sort + /v1 (X); per-tenant fair-use limits (IV).
- Scale/Scope: thousands of organizations; up to ~50 departments and a small bounded policy set per org;
  read-heavy (every later feature resolves tenant context on each request).

Design notes:
- data-model.md: `Tenant` aggregate (id, displayName, `Handle` VO unique platform-wide, contact,
  status active/suspended/archived, default locale/timezone) + `TenantId` VO; `Branding` value bundle
  (logo ref, theme/accent colors, light/dark) owned by Tenant; `Department` entity (name, optional
  parentId — depth per the clarify answer) with the invariant "cannot delete while members or children
  exist"; `OrganizationPolicySetting` (key, value bounded by a platform-defined allowed-values spec);
  `OrganizationMembership` linking actor↔tenant (capacity supplied by 008). Invariant: every
  tenant-scoped row carries `tenant_id`. Events: `OrganizationCreated`, `OrganizationStatusChanged`,
  `DepartmentCreated`/`DepartmentRemoved` via the outbox (single owner). Prisma models with tenant-aware
  composite indexes (`@@index([tenantId, ...])`), unique index on handle; migrations + any
  migrations-extra check.
- contracts/: REST routes in OpenAPI 3.1 — `GET/PATCH /v1/organizations/{id}` (profile + branding),
  `GET/POST/PATCH/DELETE /v1/organizations/{id}/departments[/{deptId}]`,
  `GET/PUT /v1/organizations/{id}/policies`, platform-admin `POST /v1/organizations` +
  `POST /v1/organizations/{id}:suspend|:archive`. Typed errors: 403 cross-tenant/unauthorized,
  409 handle-taken / non-empty-department delete / invalid status transition, 422 policy-value-out-of-
  bounds / validation. Regenerate @repo/api-client.
- application: use cases `CreateOrganization`, `UpdateOrganizationProfile`, `UpdateBranding`,
  `CreateDepartment`, `MoveDepartment`, `RemoveDepartment`, `SetOrganizationPolicy`,
  `SuspendOrganization`, `ArchiveOrganization`, queries `GetOrganization`, `ListDepartments`,
  `GetPolicies`. A `TenantContext` provided explicitly to every use case (never read from the DB row
  alone). Transactional boundaries per write; emit events via outbox.
- infrastructure: Prisma repos implementing domain ports (`TenantRepository`, `DepartmentRepository`,
  `PolicyRepository`); a tenant-scope repository guard/wrapper that injects the `tenant_id` filter on
  every tenant-owned read/write and rejects missing context; Redis for handle-claim coordination and
  per-tenant fair-use token buckets (TTL + namespaced keys, never source of truth).
- presentation: thin controllers; request/response DTOs; a tenant-context guard resolving the acting
  organization explicitly (resolution mechanism per clarify) + a policy/ability check that the actor
  administers the target org; Idempotency-Key interceptor on create POSTs; audit-write interceptor on
  all mutating paths.
- frontend: apps/admin screens — Organization profile + branding editor (light/dark preview),
  Departments manager (tree/list per clarify, create/rename/move/delete with non-empty guard),
  Policies form (bounded inputs surfacing allowed ranges), and platform-admin org list +
  suspend/archive — all via TanStack Query over @repo/api-client, @repo/ui-web + @repo/design-tokens,
  i18n strings, WCAG 2.1 AA, light/dark, prefers-reduced-motion; typed 403/409/422 handling.
- observability: spans for tenant-context resolution, org/department reads+writes; log fields
  `tenant_id`, `organization_handle`, `actor_id`, correlation id (never log secrets/PII); metrics for
  cross-tenant-denied count and per-tenant fair-use throttle events.
- quickstart.md: seed two demo organizations, create a department in each, prove a cross-tenant read is
  denied, update branding and observe it scoped to one org, run the no-cross-tenant invariant test.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per
references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI),
clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the
tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check
at both gates.
