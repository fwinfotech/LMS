# Checklist: Requirements — Enrollments & Access

**Feature ID:** `015-enrollments-access`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-013) has at least one acceptance scenario or use case;
  FR-014 (capacity) and FR-015 (transfer) are SHOULD-level and deferred (tracked below).
- [x] Every success criterion (SC-001…SC-008) is measurable; SC-002/SC-003 verified by the invariant
  gate, SC-004/SC-005/SC-006 by the integration suite (refuse-unpublished, entitlement-denial,
  enroll-other-forbidden, withdraw→access-lost), SC-001/SC-007/SC-008 are step-count / performance /
  propagation targets backed by the outbox write.
- [x] No [NEEDS CLARIFICATION] markers remain — entitlement default-allow (FR-006) resolved via the 008
  port filled by 029; invitation/origin (FR-013), capacity (FR-014), and transfer (FR-015) resolved by
  deferral in spec.md.
- [x] Deferrals tracked: invitation-based enrollment + `origin` attribute, per-course capacity/waitlist,
  course-to-course transfer, multi-learner batch enroll, admin course-roster list → deferred; web learner
  enroll UI → feature 030.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): `Enrollment.tenantId` is the single owning org; every repo read/write
  filters by `tenantId`; course tenant verified via published-in-tenant lookup; no cross-tenant path.
- [x] Security & authz (Art. V): application-layer `canManageMembers` gate for enroll/withdraw-other; self
  actions allowed; default-allow entitlement port consulted; enroll route rate-limited (30/60s).
- [x] Privacy/consent (Art. VI): no new personal-data flows; logs carry ids only, no PII.
- [x] Async/events (Art. VII/XIV): `LearnerEnrolled` / `LearnerWithdrawn` via the transactional outbox,
  drained in the write transaction; exactly once per change; single subscriber owns each event; this
  feature never calls notifications/calendar/progress directly.
- [x] API semantics (Art. X): typed errors (`EnrollForbiddenError`/`EntitlementDeniedError` 403,
  `CourseNotEnrollableError`/`EnrollmentNotFoundError` 404), correlation IDs, `/v1`; duplicate enroll is
  idempotent (no separate `Idempotency-Key` needed — natural-key + reactivate).
- [x] Contract-first (Art. XI): routes in OpenAPI 3.1 (tag `enrollments`); `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain `Enrollment` pure (no NestJS/Prisma); `EnrollmentsService`
  orchestration only; Prisma behind `EnrollmentRepository` / `CourseLookupPort`; access exposed as a port.
- [x] Frontend/a11y (Art. XVI/XIX): no UI in this slice; the learner catalog→enroll flow lands with
  feature 030 over `@repo/api-client` + the design system.
- [x] Audit (Art. II/IX): `enrollment.enrolled` and `enrollment.withdrawn` recorded append-only,
  hash-chained via the shared `AuditRecordPort`.

## Tests (Art. XX)
- [x] Unit/behavior (domain + use cases): enroll→active + idempotent re-enroll, withdraw→inactive,
  reactivate-same-id, refuse-unpublished, entitlement-denial, admin-enroll vs learner-forbidden
  (`enrollments.integration.test.ts`).
- [x] Integration (repo/outbox against local Postgres): one row per enroll + outbox event;
  `isActive` flips on withdraw; tenant-scoped reads (`enrollments.integration.test.ts`).
- [x] ≥1 safety-invariant test in `test:invariants:gate`: `enrollment.invariant.test.ts` —
  ONE TENANT (cross-tenant access check is false) + IDEMPOTENT (enroll x3 → count === 1).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (verified on local Postgres; per
  build-progress: shipped gate-green, merged to main at `e6b5628`).
