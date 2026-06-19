# Checklist: Requirements — Lessons & Content

**Feature ID:** `012-lessons-content`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-016) has at least one acceptance scenario or test.
  - FR-001/002/003 → "creates lessons in order and reorders them" integration test + reorder validation.
  - FR-004/006 → content-block validation-by-kind unit test (references only, no bytes).
  - FR-007/008 → "refuses to publish an empty lesson / one referencing an unavailable asset" + invariants.
  - FR-009 → publish/unpublish idempotency unit test.
  - FR-010/011/015 → "learner curriculum hides unpublished/not-released/locked content" integration test.
  - FR-012 → "a prerequisite locks a lesson until completion" + membership + cycle tests.
  - FR-013/014 → cross-owner reorder refused + cross-org invisibility invariant.
  - FR-016 → "removing a section cascade-deletes its lessons" + dangling-prereq test.
- [x] Every success criterion (SC-001…SC-007) is measurable and verified by a test or stated as a goal.
- [x] No [NEEDS CLARIFICATION] markers remain — both resolved in research.md (prerequisite-satisfied =
  formal completion via 016; module deletion = cascade with dangling-prereq tolerance).

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every Lesson/ContentBlock carries `tenantId`; all reads tenant-filtered; no cross-tenant path.
- [x] Security & authz (Art. V): owner/admin authorization delegated to `CoursesService.get` in the application layer.
- [ ] Privacy/consent (Art. VI): N/A — no personal data captured by this feature.
- [ ] Async/events (Art. VII/XIV): N/A — child aggregate of Course; no events emitted (011 owns the outbox).
- [x] API semantics (Art. X): typed error codes (403/409/422), correlation IDs, `/v1`. (PUT replaces are
  naturally idempotent; publish/unpublish idempotent — no Idempotency-Key header required here.)
- [x] Contract-first (Art. XI): routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): invariants in the `Lesson` aggregate; infra behind `LessonRepository`/
  `MediaAvailabilityPort`/`CompletionPort`; thin controller; use cases free of HTTP/SQL/cache.
- [x] Frontend/a11y (Art. XVI/XIX): course-builder lesson editor on `@repo/ui-web` + `@repo/design-tokens`,
  TanStack Query, WCAG 2.1 AA, light/dark, reduced-motion, timezone-correct release pickers.
- [ ] Audit (Art. II/IX): no hash-chained AuditRecord emitted by this feature. (gap — see note)

## Tests (Art. XX)
- [x] Unit (domain/use-cases): Duration VO, content-block validation, Lesson publish/restructure rules (7 unit).
- [x] Integration (repos/SQL/adapters): ordered create + reorder, learner gating, cascade, cross-course/
  owner rejection, course-publish-rule extension (9 integration).
- [x] ≥1 safety-invariant test in `test:invariants:gate` (3 invariant: no-content, unavailable-asset, isolation).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.

> Note: Article II safety invariants (no-publish-without-content, no-publish-with-unavailable-asset,
> cross-org/non-owner isolation) ARE covered. Audit-record emission (Art. IX) is not implemented for
> lesson lifecycle actions in this feature; carried as a cross-feature concern.
