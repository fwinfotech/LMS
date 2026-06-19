# Checklist: Requirements — Analytics & Reporting

**Feature ID:** `027-analytics-reporting`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-011) has at least one acceptance scenario or test.
- [x] FR-001 overview (trend + completion + role distribution) — endpoints + integration test.
- [x] FR-002 instructor own-course scoping — INV-1 invariant test.
- [x] FR-003 trailing-day window (clamped 1–365) — `enrollmentTrends` + integration.
- [x] FR-004 per-course cohort completion — `completionSummary` + integration.
- [x] FR-005 org isolation — INV-2 invariant test.
- [x] FR-006 refuse unauthorized resources (instructor-not-owner, learner) — INV-1/INV-3.
- [x] FR-007 export matches on-screen figures — CSV reuses `completionSummary`; CSV unit test.
- [x] FR-008 reporting off the transactional path — replica routing (read-only).
- [x] FR-009 role distribution admin-only — `assertAdmin` + INV-3.
- [x] FR-010 platform-health (outbox/processed signals), platform-admin only — INV-3.
- [x] FR-011 injection-safe parameterized queries — INV-4.
- [x] Every success criterion (SC-001…SC-007) is measurable; SC-002/003/005/006/007 are test-verified.
- [ ] **Gap:** FR-013 (staleness indicator), FR-014 (audit on generation), and the input plan's
  rollup/large-export/cohort/i18n items are **deferred** — tracked in plan Complexity Tracking and
  tasks D1–D5 (NOT silently dropped).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every org-scoped query filters `tenant_id`; INV-2 proves no cross-tenant
  path. (Platform-health is intentionally global and platform-admin-gated.)
- [x] Security & authz (Art. V): resource-scoped checks in the service (staff/admin/super-admin gates +
  instructor owner filter); no public route in this feature.
- [x] Privacy (Art. VI): aggregate counts only; no PII in any figure or export.
- [ ] Async/events (Art. VII/XIV): n/a this slice (read-only; no jobs). Deferred rollup/export jobs (D1/
  D2) will carry idempotency + DLQ when built.
- [x] API semantics (Art. X): `/v1` versioned, typed `ForbiddenError` (403) with correlation id; GET-only
  so no `Idempotency-Key`; (pagination deferred — current lists are small per org).
- [x] Contract-first (Art. XI): routes Swagger-tagged (`@ApiTags('analytics')`); included in OpenAPI +
  `@repo/api-client`.
- [x] Clean/Hexagonal (Art. XII): thin controller → `AnalyticsService` → `@repo/database` replica client;
  pure CSV domain helper.
- [ ] Frontend/a11y (Art. XVI/XIX): **deferred** — no UI shipped this slice (task D4).
- [ ] Audit (Art. II/IX): report/export generation not yet audited — tracked gap (FR-014 / task D5).

## Tests (Art. XX)
- [x] Unit present and passing — `domain/csv.test.ts`.
- [x] Integration present (skips without test DB) — `analytics.integration.test.ts`.
- [x] ≥1 safety-invariant test in `test:invariants:gate` — `analytics.invariant.test.ts`
  (owner-scoped, tenant-isolated, role-gated).

## Gates
- [x] `pnpm turbo run typecheck lint build` green (merged at fd0d640; gate-green per build progress).
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
