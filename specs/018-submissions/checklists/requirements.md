# Checklist: Requirements — Submissions

**Feature ID:** `018-submissions`

> A quality gate, not a task list. Each item is checkable and traceable to a requirement, success
> criterion, or constitution article.

## Requirements coverage
- [x] Every functional requirement (FR-001…FR-015) has at least one acceptance scenario or test.
- [x] Every success criterion (SC-001…SC-008) is measurable and verified by a test or observable behavior.
  - SC-001 single capture / SC-002 no-grade-before-exists / SC-004 AV-gated files / SC-005 cross-tenant
    are covered by `submission.invariant.test.ts`.
- [ ] No [NEEDS CLARIFICATION] markers remain — TRACKED: late-submission policy (FR-006) and
  latest-vs-highest attempt counting (FR-007) deferred; current default is on-time-only +
  maximum-attempts-as-configured.

## Constitution compliance
- [x] Multi-tenancy (Art. IV): every read/write tenant-filtered; cross-tenant `rawById` returns null.
- [x] Security & authz (Art. V): learner submits only their own enrolled attempt (017 `getForLearner`);
  grader list gated by course ownership (`getForAuthor`); submit route rate-limited.
- [~] Privacy/consent (Art. VI): submit captures answers/file references, not direct PII; no per-route
  consent gate wired in this slice (inferred — gating handled upstream where PII is captured).
- [x] Async/events (Art. VII/XIV): `SubmissionReceived` via the transactional outbox; downstream
  (019/021) own it; no direct call into grading/notifications.
- [x] API semantics (Art. X): typed errors (403/409/422); `/v1`; rate-limited submit POST.
  - [~] `Idempotency-Key` header not used; single-capture guaranteed by the DB unique constraint instead
    (documented deviation in plan.md / research.md).
  - [~] Pagination not applied to the submission lists (bounded per assessment/learner — follow-up).
- [x] Contract-first (Art. XI): routes in the OpenAPI 3.1 doc; `@repo/api-client` regenerated.
- [x] Clean/Hexagonal (Art. XII): domain pure; repository behind `SubmissionRepository`; service free of
  HTTP/SQL/Redis (Art. III).
- [ ] Frontend/a11y (Art. XVI/XIX): submit/review UI ships with the experience slices (030 web / 036
  mobile), not in this backend slice.
- [x] Audit (Art. II/IX): `submission.received` written append-only (hash-chained via 025).

## Tests (Art. XX)
- [x] Unit/domain behavior present and passing (aggregate status, grade-on-existing).
- [x] Integration (Prisma repo, unique-constraint single capture, cross-tenant) present and passing.
- [x] ≥1 safety-invariant test in `test:invariants:gate` (no-grade-before-exists + 3 more).

## Gates
- [x] `pnpm turbo run typecheck lint build` green.
- [x] `pnpm test:integration` + `pnpm test:invariants:gate` green.
