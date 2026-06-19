# Quickstart: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`

Author a mixed-kind assessment, set a timezone-correct deadline + attempt rules, publish, and confirm an
enrolled learner sees the questions but never the answer key.

## Prerequisites
- Local Postgres reachable via `TEST_DATABASE_URL` / `DATABASE_URL` (see memory: *Local Postgres DB
  tests*).
- Features 011 (courses) and 015 (enrollments) present (this module imports `CoursesModule`,
  `EnrollmentsModule`).

## Run the tests for this slice
```bash
# domain unit tests (question validation, publish + draft-only invariants)
pnpm --filter @repo/api vitest run src/modules/assessments/assessments.domain.test.ts

# integration / safety-invariant tests (answers withheld, enrollment+published gate, cross-tenant)
pnpm --filter @repo/api vitest run src/modules/assessments/assessment.invariant.test.ts

# full gates
pnpm turbo run typecheck lint build && pnpm test:invariants:gate
```

## End-to-end demo (API)
Authenticate as an instructor who owns a published course, then:

```bash
# 1) Create a draft assessment under the course
curl -XPOST /v1/courses/$COURSE/assessments -d '{"title":"Module 1 Quiz"}'   # → { id, published:false, ... }

# 2) Set a mixed-kind question set (replaces the whole list; draft only)
curl -XPUT /v1/assessments/$ASMT/questions -d '{"questions":[
  {"type":"mcq_single","prompt":"2+2?","options":["3","4","5"],"correctAnswers":[1],"points":1},
  {"type":"mcq_multi","prompt":"Primes?","options":["2","3","4"],"correctAnswers":[0,1],"points":2},
  {"type":"true_false","prompt":"Sky is blue?","correctAnswers":[1]},
  {"type":"short_text","prompt":"Capital of France?","correctAnswers":["Paris","paris"]}
]}'

# 3) Set a deadline (UTC instant) + 10-minute limit + 2 attempts
curl -XPATCH /v1/assessments/$ASMT -d '{"dueAt":"2026-06-30T17:00:00Z","timeLimitMinutes":10,"maxAttempts":2}'

# 4) Publish (writes an append-only audit record; idempotent)
curl -XPOST /v1/assessments/$ASMT/publish      # → { published:true }

# A draft with zero questions returns 422 on publish (publish-needs-questions invariant).
```

## Verify the answer key is withheld (as an enrolled learner)
```bash
# Enroll a learner (feature 015), then fetch the take view:
curl /v1/assessments/$ASMT/take
# → questions have { id, position, type, prompt, options, points } — NO correctAnswers.
# → dueAt is the same absolute instant for every learner; render it in each viewer's local zone.
# → "closed": true once dueAt has passed.
```

Expected guardrails:
- Unpublished assessment via `/take` → **404**.
- Published but not enrolled → **403**.
- Same assessment requested by another organization → **404** (tenant isolation).

> The timed attempt + answer-submission flow itself lives in **018-submissions**.
