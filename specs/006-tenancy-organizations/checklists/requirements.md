# Checklist: Requirements — Tenancy & Organizations

**Feature ID:** `006-tenancy-organizations`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-012) has at least one acceptance scenario or use case.
- [x] Every success criterion (SC-001…SC-007) is measurable; SC-001/003/004 verified by tests
  (no-cross-tenant invariant, handle-uniqueness integration, policy-bounds), SC-005/SC-007 are
  performance/propagation targets.
- [x] No [NEEDS CLARIFICATION] markers remain — org resolution (X-Org-Id header), department depth
  (nested, single optional parent), and policy catalog (3 policies) are resolved in spec.md.
- [x] Deferrals tracked: `OrganizationMembership` → 008; department rename/move + full admin UX → 031;
  dedicated per-tenant token bucket → follow-up.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every tenant-owned row carries `tenant_id`; repos filter by tenant +
  `deletedAt: null`; explicit `X-Org-Id` context (never inferred from DB); no cross-tenant path.
- [x] Security & authz (Art. V): resource scoping in the application layer; actor-authorization layering
  supplied by 008 (documented); public routes inherit the shared 001 rate-limit.
- [x] Privacy/consent (Art. VI): no new personal-data flows introduced by this slice (org profile +
  branding are org-level, not subject PII).
- [x] Async/events (Art. VII/XIV): `OrganizationCreated` / `OrganizationStatusChanged` via the outbox,
  drained in the write transaction; single subscriber model preserved.
- [x] API semantics (Art. X): typed error codes (`HANDLE_TAKEN` 409, `DEPARTMENT_NOT_EMPTY` 409,
  `POLICY_OUT_OF_BOUNDS` 422, `ORGANIZATION_NOT_FOUND` 404), correlation IDs, pagination, `/v1`.
- [x] Contract-first (Art. XI): routes in OpenAPI 3.1; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure (no NestJS/Prisma); `TenantService` orchestration only;
  Prisma behind `TenantRepository`/`DepartmentRepository`/`PolicyRepository` ports.
- [x] Frontend/a11y (Art. XVI/XIX): admin Organizations list over `@repo/api-client` + design system
  (full profile/branding/department/policy admin UX deferred to 031).
- [x] Audit (Art. II/IX): every mutating route carries `@Audit(...)`; records are append-only,
  hash-chained via the 025 audit adapter.

## Tests (Art. XX)
- [x] Unit (domain): `domain/tenant.test.ts` — Handle VO, aggregate events, status transitions, updates.
- [x] Integration: `tenancy.integration.test.ts` — handle uniqueness, outbox event, department manage +
  non-empty-delete block, policy-catalog validation (integration 11/11 per build-progress).
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `no-cross-tenant.invariant.test.ts`
  (invariants 5/5 per build-progress).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (verified on local Postgres).
