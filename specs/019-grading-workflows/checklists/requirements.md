# Checklist: Requirements — Grading Workflows

**Feature ID:** `019-grading-workflows`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-010) has at least one acceptance scenario or test.
- [x] Every success criterion (SC-001…SC-006) is measurable and verified by a test
      (no-grade-before-submission, owner-only, idempotent re-grade, score finalized on the submission).
- [~] [NEEDS CLARIFICATION] markers tracked: auto-vs-manual type split, structured-rubric requirement, and
      regrade policy/history are carried as open questions; the related source-prompt scope (draft/finalize
      state, queue, outbox, regrade, UI) is tracked as gaps G-1…G-8 in `tasks.md`.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): submission loaded by `(tenantId, id)`; all reads tenant-scoped; no
      cross-tenant path.
- [x] Security & authz (Art. V): resource-scoped — `assessments.getForAuthor` enforces the owning
      instructor (org-admin override) for both auto and manual grading.
- [~] Privacy/consent (Art. VI): no new personal-data flow; grade fields ride on the submission record.
- [~] Async/events (Art. VII/XIV): grading is synchronous and idempotent; **no** outbox event / queued
      job in this slice (deferred — G-3/G-4).
- [~] API semantics (Art. X): `/v1`; typed 403/404/422. **No** `Idempotency-Key` (deterministic re-run);
      no pagination (no collection endpoint shipped).
- [~] Contract-first (Art. XI): routes implemented; **not** yet in the OpenAPI doc / `@repo/api-client`
      (G-8).
- [x] Clean/Hexagonal (Art. XII): domain scoring pure; thin controller; persistence behind the
      submissions repository; audit/clock behind ports.
- [ ] Frontend/a11y (Art. XVI/XIX): no UI shipped in this slice (G-7).
- [x] Audit (Art. II/IX): grade finalization writes an append-only `AuditRecord` (`grade.finalized`).

## Tests (Art. XX)
- [x] Unit (domain scoring policy) present and passing (`grading.domain.test.ts`).
- [x] Integration (owning-instructor grade, non-owner refused, persisted submission row) present and
      passing (`grading.invariant.test.ts`).
- [x] ≥1 safety-invariant test in `test:invariants:gate` — no-grade-before-submission (INV-1) + resource
      scoping (INV-2).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
