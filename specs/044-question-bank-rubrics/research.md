# Research: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics`

Brief record of the key decisions made building the slice, and the alternatives weighed. The product
forks were resolved in the spec's `## Clarifications` (Session 2026-06-20); those answers are honored as
fixed inputs and are restated here only where they drive a technical choice.

## Decisions

### D1 — Snapshot-on-add with an immutable version chain
The clarified decision (FR-004): adding a banked item **copies** its content onto the assessment, and
editing a bank item produces a **new version**. **Chosen:** a `BankItem` with an append-only
`BankItemVersion` chain (each version carries the full `{ type, prompt, options, correctAnswers, points }`
payload and a monotonically increasing `versionNumber`); `QuestionBankService.addToAssessment` writes the
*current version's* content into a new `Question` row on a draft assessment, stamping `bankItemId` +
`bankVersionId` for provenance. **Alternative:** a live foreign key from `Question` to `BankItem` resolved
at take time. **Why:** a live reference would mutate in-flight (and published) assessments on every bank
edit, breaking fairness and changing the answer key learners already saw — exactly what FR-004 forbids.
The snapshot makes the assessment self-contained; the version link only enables an explicit opt-in re-sync.

### D2 — Re-sync is draft-only and explicit
**Chosen:** `QuestionBankService.resyncQuestion` re-copies the latest `BankItemVersion` onto a
`Question`, and throws `CannotEditPublishedAssessmentError` (reused from 017's `Assessment`) when the
assessment is published. **Alternative:** auto-sync drafts on every bank edit. **Why:** FR-004 says an
assessment "MAY explicitly opt in to re-sync … while in draft"; auto-sync would surprise an author
mid-edit and is indistinguishable from the live-reference behavior D1 rejects. Published assessments
"retain the snapshot they were published with" — enforced by the same draft-only guard 017 already uses
for `setQuestions`.

### D3 — Pool draw sampled once at attempt start, persisted to `AttemptSelection`
The clarified decision (FR-007): sample once and fix for the attempt. **Chosen:** at submission/attempt
start, `PoolService.drawForAttempt` runs a Postgres `ORDER BY random() … LIMIT n` over the pool's eligible
items (raw SQL) and persists the drawn `questionId` set as an `AttemptSelection` keyed by
`(tenantId, submissionId)`; subsequent take-view reads return the persisted selection. **Alternative:**
deterministic seed `hash(attemptId, poolId)` recomputed on each view, or re-sampling per view.
**Why:** re-sampling per view violates FR-007 (reroll-to-skip). A persisted selection binds captured
answers correctly across refresh and matches 018's attempt grain (no new attempt aggregate). A seeded
recompute is viable but couples the draw to a stable seed source and still must guard the eligible-set
changing mid-attempt; persisting the result is simpler and audit-friendly. Raw SQL is sanctioned for this
hot/single-round-trip path (Art. IX).

### D4 — Per-kind proportional partial credit, integer fixed-point, floored at 0
The clarified rule (FR-011). **Chosen:** a pure `scoreQuestion(question, response, { negativeMarking })`
replacing 019's all-or-nothing `gradeAnswers` correctness branch:
- `mcq_multi`: `(correctSelected − incorrectSelected) ÷ totalCorrect`, floored at 0 (unless
  `negativeMarking`, then the floor is removed but the question never goes below `−points`);
- `matching`: `correctPairs ÷ totalPairs`;
- `fill_blank`: `correctBlanks ÷ totalBlanks`;
- `numeric`: full-or-zero within tolerance/range;
- `mcq_single` / `true_false` / `short_text`: unchanged all-or-nothing.
Earned points are carried as **integer points×100** internally to avoid float drift, summed, then divided
back. **Alternative:** float points throughout. **Why:** proportional kinds produce fractions; SC-007
requires re-grade to yield "exactly 1 grade with an unchanged value", which is fragile under float
rounding. Negative marking is an assessment flag, default off (FR-011, India-market default).

### D5 — Rubric is a reusable grid; grading record is per-submission
**Chosen:** `Rubric` → ordered `RubricCriterion` (each with a `weight`) → ordered `RubricLevel` (each with
`points`); attachable to an `Assessment` or a `Question`. Grading writes a `RubricAssessment` with one
`RubricCriterionScore` (chosen level + optional comment) per criterion; `scoreRubric` computes the
weighted sum of chosen-level points. **Alternative:** store rubric selections inline on the submission as
JSON. **Why:** FR-012 requires a rubric be **reusable** across assessments and items, so it cannot live on
one submission; a normalized grid also lets `scoreRubric` and weighting (FR-014) be a pure function over
structured rows, and supports the audit of which levels were chosen (FR-017).

### D6 — Rubric grading is optional by default, enforced only when attached
The clarified decision (FR-018). **Chosen:** `GradingService.manualGrade` keeps the existing free-form
overall-score path for subjective items with no rubric attached; when a rubric is attached the new
`rubricGrade` use case requires **one level per criterion** (throws `RubricIncompleteError` → 409
otherwise) before finalizing; an assessment-level `requireRubric` flag makes the rubric mandatory for its
subjective items. **Alternative:** always require a rubric for subjective items. **Why:** FR-018 keeps
the free-form path as the default and makes the requirement "configurable with a non-mandatory default" —
forcing a rubric everywhere would break the 019 manual path teachers already use.

### D7 — New question kinds extend the 017 catalog and `validateQuestion`
**Chosen:** widen `QUESTION_TYPES` to add `long_text`, `numeric`, `matching`, `fill_blank`,
`file_upload`; extend `validateQuestion` with per-kind validity (numeric: expected value + tolerance or
`[min,max]`; matching: left items → correct right indices; fill_blank: per-blank accepted strings;
long_text/file_upload: no auto-key, routed to human grading); the learner take view strips
`correctAnswers`/tolerances/match keys for every new kind (FR-010), reusing 017's `learnerView` mapper
extended per kind. **Alternative:** a separate model per kind. **Why:** 017 already stores `options` +
`correctAnswers` as JSON on one `Question` row; encoding the new kinds' keys in the same JSON shape keeps a
single take/grade path and the single answer-key-withholding invariant, rather than fanning out into
per-kind tables and N take views.

### D8 — Reuse 018/019 wiring; no new grade store, no new attempt aggregate
**Chosen:** rubric grades land on the existing `Submission` fields (`score`/`maxScore`/`feedback`/
`status`/`gradedAt`/`gradedBy`) via `SubmissionsService.applyGrade`, exactly as 019 does, so
"one grade per submission" stays structural and "no grade before submission" (Art. II GATE) is preserved;
the pool draw binds to the existing `Submission` attempt, adding only `AttemptSelection`. **Alternative:**
a dedicated `RubricGrade` table. **Why:** consistency with 019 (which owns no grade table) keeps re-grade
idempotency and tenant scoping in one place; the `RubricAssessment` rows are the *inputs* to the score,
while the *result* remains the submission's grade.

### D9 — Owner/admin authz and tenant isolation reuse the 017/019 path
**Chosen:** authoring bank items / pools / rubrics and rubric grading all authorize through
`CoursesService.get` (course owner / org-admin) for assessment-attached actions, and a tenant-scoped
ownership check for bank/pool/rubric library actions; every repository query filters by `tenantId`.
**Alternative:** a new policy surface. **Why:** FR-015/SC-008 mirror the resource-scoped checks 019
already enforces via `assessments.getForAuthor`; reusing them avoids a second authorization model.

## Open follow-ups (carried, not blocking)
- Multi-section pools and per-section ordering/weighting composition (one pool section ships now; D3/plan).
- A learner-facing rubric *feedback* view (chosen levels + comments shown post-grade) — depends on the web
  surface; the data is captured here.
- Per-question (not just per-assessment) negative-marking and per-blank case/whitespace normalization
  options for `fill_blank` (D4/D7).
- A `RubricUpdated`/`BankItemDeprecated` event if a downstream consumer (e.g. notifications to authors
  using a since-edited item) appears (D1).
- Caching the pool's eligible-item-count for the sufficiency check if bank/pool volume grows (Art. VIII).
