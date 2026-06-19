# Checklist: Requirements — Courses Management

**Feature ID:** `011-courses-management`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-013) has at least one acceptance scenario (P1–P3).
- [x] Every success criterion (SC-001…SC-007) is measurable and verified by a test (publish-gate,
  one-announcement, cross-tenant, non-owner refusal, slug-uniqueness).
- [x] No [NEEDS CLARIFICATION] markers remain — the three source clarifications (address mutability,
  required-content rule, co-instructor support) are resolved in Assumptions and marked `(inferred)`.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every query filtered by `tenant_id`; `(tenant_id, slug)` unique; no
  cross-tenant read/write path (INV-2).
- [x] Security & authz (Art. V): resource-scoped `canManageResource` (owner + org-admin override) in the
  application layer; all routes behind `JwtAuthGuard` (INV-3).
- [x] Privacy/consent (Art. VI): courses are authored content, not personal-data subject flows — n/a;
  no PII in course rows or logs.
- [x] Async/events (Art. VII/XIV): `CoursePublished`/`CourseCreated`/`CourseUnpublished` written to the
  outbox in the same transaction as the state change; downstream (catalog 014) is the single subscriber;
  publish is idempotent under concurrency (INV-1, INV-4).
- [x] API semantics (Art. X): typed errors (403/409/422), correlation IDs, pagination + state filter,
  `/v1`. *(Publish uses no `Idempotency-Key` — idempotency via aggregate state + version; recorded in
  plan Complexity Tracking.)*
- [x] Contract-first (Art. XI): routes annotated for the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure (aggregate + VO + policy + errors); infra behind
  `CourseRepository`; thin controller; service free of HTTP/SQL/Redis.
- [x] Frontend/a11y (Art. XVI/XIX): `apps/web` course view via `@repo/api-client` + design tokens; i18n;
  WCAG; light/dark; reduced-motion.
- [x] Audit (Art. II/IX): `course.created` / `course.published` / `course.unpublished` written
  append-only via the `AuditRecordPort`.

## Tests (Art. XX)
- [x] Unit (domain/use-cases) present and passing — 8 cases (`courses.domain.test.ts`).
- [x] Integration (repo/SQL/outbox) present and passing — 7 cases (`courses.integration.test.ts`).
- [x] ≥1 safety-invariant test in `test:invariants:gate` — 3 cases (`course-publish.invariant.test.ts`):
  no-publish-without-content, cross-org invisibility, non-owner refusal.

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green; boot-verified e2e.
