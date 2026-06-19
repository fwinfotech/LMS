# Quickstart: Question Banks & Rubric Grading

**Feature ID:** `044-question-bank-rubrics`

Demonstrates the slice end-to-end: author a reusable bank item, snapshot it into an assessment, version +
re-sync it, configure a pool that draws N (and prove the shortfall guard), see two learners draw distinct
fixed selections, score a multiple-select with partial credit, and finalize an idempotent rubric grade —
all under tenant isolation and owner-only authz.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory).
- A course you own (006/008) with a **draft** assessment (017) and at least two enrolled learners (015).
- 018 submissions + 019 grading available (this slice extends both).

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- question-bank
pnpm --filter @repo/api test -- rubrics
pnpm --filter @repo/api test -- grading      # partial-credit + rubric-grade integration
# or run the whole gate
pnpm gate
```
The integration suites
(`apps/api/src/modules/question-bank/question-bank.integration.test.ts`,
`apps/api/src/modules/rubrics/rubrics.integration.test.ts`, and the extended
`apps/api/src/modules/grading/grading.integration.test.ts`) and the invariant suites
(`question-bank.invariant.test.ts`, `grading.invariant.test.ts`) run against `TEST_DATABASE_URL` and are
skipped when no test DB is configured.

## Demo over HTTP
Authenticate as the course-owning instructor (obtain an access token via `/v1/auth/login`) and set
`Authorization` / org headers as usual.

1. **Author a bank item** (idempotent create):
   ```
   POST /v1/question-bank/items
   Idempotency-Key: <uuid>
   { "type": "mcq_multi", "prompt": "Pick the prime numbers", "options": ["2","3","4","6"],
     "correctAnswers": [0,1], "points": 4, "tags": ["math","primes"] }
   → 201 { "id": "<itemId>", "currentVersion": { "versionNumber": 1, ... }, "tags": ["math","primes"] }
   ```

2. **Snapshot it into the draft assessment** (FR-003/004):
   ```
   POST /v1/assessments/{assessmentId}/questions/from-bank
   { "bankItemIds": ["<itemId>"] }
   → 200 (author view now contains a snapshot Question stamped with bankItemId + bankVersionId)
   ```

3. **Edit the bank item → new version, then re-sync the draft** (FR-004):
   ```
   POST /v1/question-bank/items/{itemId}/versions
   Idempotency-Key: <uuid>
   { "type": "mcq_multi", "prompt": "Pick the primes ≤ 6", "options": ["2","3","4","6"],
     "correctAnswers": [0,1], "points": 4 }
   → 201 { "versionNumber": 2, ... }     # the snapshot in step 2 is UNCHANGED

   POST /v1/assessments/{assessmentId}/questions/{questionId}/resync
   → 200 (snapshot now matches version 2 — draft only)
   ```

4. **Configure a pool section drawing N — prove the shortfall guard** (FR-005/006/SC-003):
   ```
   PUT /v1/assessments/{assessmentId}/pool-section
   { "selectorTag": "math", "drawCount": 50 }
   → 409 PoolShortfallError { "eligibleCount": 1, "drawCount": 50 }

   PUT /v1/assessments/{assessmentId}/pool-section
   { "selectorTag": "math", "drawCount": 1 }
   → 200 { "poolId": "...", "drawCount": 1, "eligibleCount": 1 }
   ```

5. **Two learners draw distinct, fixed selections** (FR-007/SC-002): publish the assessment, then as each
   learner open the take view and submit:
   ```
   GET /v1/assessments/{assessmentId}/take      # learner A — draws its N-item AttemptSelection
   GET /v1/assessments/{assessmentId}/take      # re-open as A → SAME questions (fixed per attempt)
   GET /v1/assessments/{assessmentId}/take      # learner B → independently drawn N items
   ```
   Both see the same question count and total available points; correct answers/tolerances/match keys are
   absent for every kind (FR-010/SC-004).

6. **Partial-credit auto-grade** (FR-011/SC-005): a learner selects only option 0 of the 2-correct
   multi-select, then:
   ```
   POST /v1/grading/submissions/{submissionId}/auto
   → 200 { "score": 2, "maxScore": 4, ... }     # (1 correct − 0 incorrect) / 2 correct × 4 pts = 2
   ```
   (Strictly between 0 and full — no all-or-nothing.)

7. **Build a rubric and finalize a rubric grade (twice → idempotent)** (FR-013/016/SC-006/SC-007):
   ```
   POST /v1/rubrics
   Idempotency-Key: <uuid>
   { "name": "Essay rubric",
     "criteria": [ { "label": "Argument", "weight": 2,
                     "levels": [ { "label": "Strong", "points": 5 }, { "label": "Weak", "points": 2 } ] },
                   { "label": "Grammar", "weight": 1,
                     "levels": [ { "label": "Clean", "points": 3 }, { "label": "Errors", "points": 1 } ] } ] }
   → 201 { "id": "<rubricId>", ... }

   POST /v1/assessments/{assessmentId}/rubric   { "rubricId": "<rubricId>", "requireRubric": true }
   → 200

   POST /v1/grading/submissions/{subjectiveSubmissionId}/rubric-grade
   { "rubricId": "<rubricId>",
     "selections": [ { "criterionId": "<argument>", "levelId": "<strong>" },
                     { "criterionId": "<grammar>",  "levelId": "<clean>"  } ] }
   → 200 { "score": 13, "maxScore": 13, "status": "graded" }   # (2×5) + (1×3) = 13

   # re-send the identical grade → exactly one grade, unchanged value (idempotent)
   POST /v1/grading/submissions/{subjectiveSubmissionId}/rubric-grade  { same body }
   → 200 { "score": 13, "maxScore": 13, "status": "graded" }
   ```

## Negative paths
- **Incomplete rubric** (a criterion with no level chosen) → `409 RubricIncompleteError`.
- **Non-owner grades** (a submission whose course belongs to another instructor) → `403 ForbiddenError`.
- **Edit a published assessment** via `from-bank` / `resync` / `pool-section` → `409`
  `CannotEditPublishedAssessmentError`.
- **Invalid new-kind key** (numeric with no expected value, matching with no keys) → `422`
  `ValidationFailedError`.

## Tenant-isolation check
- Authenticate as an instructor in a **different** organization and:
  - `GET /v1/question-bank/items?tag=math` → does not return the item from step 1 (FR-002/SC-008).
  - `GET /v1/rubrics/{rubricId}` → `404` (the rubric from step 7 is invisible cross-org).
  - Attempt `POST …/rubric-grade` on the other org's submission → `404` (loaded by `(tenantId, id)`).

## Cross-module check
After step 6, the extended `gradeAnswers` (019) uses `scoreQuestion`, so an objective attempt mixing a
correct single-choice and a half-correct multi-select returns a non-integer-free, proportional total; the
grade persists on the `Submission` exactly as before (one grade, no duplicate), and `RubricGradeFinalized`
is observable on the outbox after step 7.
