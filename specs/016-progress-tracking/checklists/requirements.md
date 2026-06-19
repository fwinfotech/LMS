# Checklist: Requirements — Progress Tracking

**Feature ID:** `016-progress-tracking`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-013) has at least one acceptance scenario (P1–P3).
- [x] Every success criterion (SC-001…SC-007) is measurable and verified by a test:
  - SC-002 / SC-006 (idempotency, no duplicates) → `progress.integration.test.ts` (count == 1).
  - SC-003 (enrolled-only) → `progress.invariant.test.ts` (ENROLLED-ONLY).
  - SC-004 (0–100 bound) → `percentage` helper + integration (50 → 100, never > 100).
  - SC-005 (no cross-org leakage) → `progress.invariant.test.ts` (cross-tenant read = 0).
  - SC-007 (completion signal == 100) → `computeFor` reaches 100 on full completion.
- [x] [NEEDS CLARIFICATION] markers from the source prompt resolved as carried assumptions in spec.md
  (completion condition = "marked complete"; criterion = all countable lessons; offline = via the
  idempotent record path; no persisted course-progress / criteria config in this release). (inferred)

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every completion query filtered by `tenant_id`; cross-tenant invariant test.
- [x] Security & authz (Art. V): own-progress derived from the JWT principal; non-enrolled → 403; routes
  behind `JwtAuthGuard`.
- [x] Privacy/consent (Art. VI): no net-new PII beyond 015; events carry identifiers only, no PII.
- [x] Async/events (Art. VII/XIV): `LessonCompleted` via the 003 outbox, single owner; idempotent record
  swallows P2002 so replays are safe and emit no duplicate event.
- [x] API semantics (Art. X): typed errors (403/404), `/v1`, recomputed progress returned from the
  completion POST. *(Idempotency-Key not required — completion is naturally idempotent on
  `(tenant, learner, lesson)`. (inferred))*
- [x] Contract-first (Art. XI): routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): `ProgressService` pure; Prisma behind `CompletionRepository` /
  `PublishedLessonLookup`; cross-feature deps (015 enrollment, 012 lessons) behind ports/services.
- [ ] Frontend/a11y (Art. XVI/XIX): N/A in this slice — learner progress UI ships with 030/034–035.
- [ ] Audit (Art. II/IX): no hash-chained audit record written for completions (high-volume,
  non-sensitive; the `LessonCompleted` outbox event is the trail). (inferred)

## Tests (Art. XX)
- [x] Unit (domain/use-cases): `percentage` bound/round/zero-total behavior.
- [x] Integration (repos/SQL/adapters): idempotent record + percentage, refusals, `CompletionAdapter`.
- [x] ≥1 safety-invariant test in `test:invariants:gate`: ENROLLED-ONLY + cross-tenant isolation.

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green (merged at `b479b8d`).
