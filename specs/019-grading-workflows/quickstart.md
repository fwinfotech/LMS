# Quickstart: Grading Workflows

**Feature ID:** `019-grading-workflows`

Demonstrates the grading slice end-to-end: auto-grade objective answers, idempotent retry, manual
override, and the two safety refusals (non-existent submission, non-owner).

## Prerequisites
- Local Postgres reachable via `TEST_DATABASE_URL` (see memory: *Local Postgres DB tests*).
- The 015–018 invariant gate green (this is a GATE feature — Art. II).
- API deps installed: `pnpm install` at the repo root.

## Run the tests for this slice
```bash
# pure scoring policy (no DB)
pnpm --filter @repo/api test -- grading.domain.test.ts

# safety invariants + grading behavior (needs Postgres)
pnpm --filter @repo/api test -- grading.invariant.test.ts

# the GATE
pnpm test:invariants:gate
```

## Demo via the API
With the API running and a JWT for an **instructor who owns the course** (see auth quickstart):

```bash
# 1. Auto-grade a received submission's objective answers
curl -X POST /v1/grading/submissions/<submissionId>/auto -H "Authorization: Bearer <jwt>"
#   → 200 { submissionId, score, maxScore, status: "graded", feedback: null }

# 2. Retry — idempotent re-grade, still exactly one grade, same value
curl -X POST /v1/grading/submissions/<submissionId>/retry -H "Authorization: Bearer <jwt>"
#   → 200 same score

# 3. Manually override the overall score + feedback (maxScore defaults to assessment total points)
curl -X POST /v1/grading/submissions/<submissionId>/grade \
  -H "Authorization: Bearer <jwt>" -H "Content-Type: application/json" \
  -d '{ "score": 8, "feedback": "Good work; revisit Q3." }'
#   → 200 { score: 8, maxScore: <total>, status: "graded", feedback: "..." }
```

## Observe the safety behavior
- Grade a **non-existent** submission → refused (no grade created) — the no-grade-before-submission GATE.
- Grade as an instructor who does **not** own the submission's course (even same org) → refused
  (resource-scoped authz, Art. V).
- Every successful grade writes a `grade.finalized` append-only audit record.

## What this slice does NOT do (see tasks.md gaps)
No draft/finalize visibility gating, no grading queue listing, no background worker/outbox event, no
regrade-of-finalized, no rubric, and no web UI.
