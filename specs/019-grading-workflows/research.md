# Research: Grading Workflows

**Feature ID:** `019-grading-workflows`

Brief record of the key decisions taken for the shipped slice and the alternatives considered. Items
marked *(inferred)* are derived from the implementation, not the source prompt.

## Decisions

- **Store the grade on the `Submission` row, not a separate `Grade` aggregate** *(inferred)*. A submission
  has exactly one grade, so reusing `submissions.applyGrade` makes one-grade-per-submission and the
  no-grade-before-submission GATE invariant trivially true. *Alternative rejected:* a standalone `Grade`
  table with a `(tenant_id, submission_id)` unique — duplicates existence/uniqueness logic the submission
  already owns.

- **Grade synchronously on the request path** *(inferred)*. Scoring is a small in-memory computation over
  a submission's answers; correctness is provable without a queue. *Alternative rejected (deferred):*
  BullMQ worker + SKIP LOCKED durable picker + DLQ + missed-tick alarm, as the source plan envisioned —
  added operational surface not needed at this slice's scale.

- **Auto-score every question type against its correct answers; "manual" grade is an overall override**
  *(inferred)*. Selection types (mcq_single/mcq_multi/true_false) use set-equality (order-insensitive);
  short text uses trimmed, lower-cased string match; a missing answer is incorrect. Manual grading records
  an overall score + free-form feedback, defaulting the maximum to the assessment's total points.
  *Alternative rejected (deferred):* a structured rubric of weighted criteria.

- **Resource-scoped authz via `assessments.getForAuthor`** . Reusing the assessment-author check (owning
  instructor, org-admin override) for both auto and manual grading keeps a single ownership rule and also
  yields the assessment's questions/correct answers in one call.

- **Idempotent retry by re-running auto-grading**. `/retry` calls the same deterministic `autoGrade`, so
  re-runs produce the same single grade with no double-counting — no `Idempotency-Key` header needed.

- **Append-only audit on grade finalization**. Every grade writes a `grade.finalized` `AuditRecord`
  (Art. II/IX). *Alternative rejected:* logging only — not auditable.

## Deferred (source-prompt scope not built — see tasks.md G-1…G-8)
- Draft→finalized state machine with learner-visibility gating.
- `GradeCalculated` outbox event with a single downstream subscriber.
- Persisted grading queue + listing endpoint with waiting-time/attempt reporting.
- Regrade-of-finalized with retained history.
- Instructor grading-queue / manual-grading and learner Grades web UIs.
- OpenAPI doc entries + `@repo/api-client` regeneration.

## Open questions (carried from the source prompt)
- Exact auto-gradable vs manual-only type split and per-type partial-credit/weighting rule.
- Whether a structured rubric is required for manual grading.
- Regrade policy (auto re-score vs manual re-review), who may request it, and whether prior finalized
  grades are preserved as history or replaced.
