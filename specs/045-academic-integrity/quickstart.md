# Quickstart: Academic Integrity

**Feature ID:** `045-academic-integrity`

Demonstrates the slice end-to-end: set an integrity policy on an assessment, hand in a submission, watch
the off-request originality check attach a single integrity report, prove the grader/learner visibility
split, hold a flagged submission from auto-grading, acknowledge it, and exercise the consent,
tenant-isolation, and idempotency negative paths.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres + Redis (see the run-full-stack-locally
  memory). The worker runs the outbox relay (`WORKER_MODE=worker`) so `SubmissionReceived` is dispatched
  to the integrity subscriber and the `integrity.originality` BullMQ queue drains.
- A published 017 assessment with at least one `short_text` question and an enrolled learner (015).
- 018 submissions + 019 grading wired (this slice extends both).
- Providers default to the in-memory fakes (`INTEGRITY_ORIGINALITY_PROVIDER=fake`,
  `INTEGRITY_PROCTORING_PROVIDER=fake`) — no external vendor needed for the demo.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- integrity
# or run the whole gate (includes the invariants gate)
pnpm gate
```
The integration suite (`apps/api/src/modules/integrity/integrity.integration.test.ts`) and the invariant
suite (`integrity.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when no test DB is
configured. The invariant suite is wired into `pnpm test:invariants:gate` (consent-absent monitored-start
refusal + fail-closed auto-grade gate).

## Demo over HTTP
Authenticate and set `Authorization` / `X-Org-Id` as usual.

1. As the instructor (course owner), set the integrity policy — originality on, hold flagged:
   ```
   PUT /v1/assessments/{assessmentId}/integrity-policy
   { "originalityEnabled": true, "flagSimilarityPct": 60, "holdFlagged": true,
     "corpus": "external_only", "providerUnavailableStance": "fail_closed", "monitoringRequired": false }
   → 200 { ...stored policy... }
   ```
2. As the enrolled learner, submit an attempt (018 `POST /v1/assessments/{id}/submissions`). The hand-in
   returns immediately — no originality delay (SC-002). The `SubmissionReceived` event drives the
   originality job in the worker.
3. As the grader, read the full report (typically present within a few seconds):
   ```
   GET /v1/submissions/{submissionId}/integrity-report
   → 200 { "riskLevel": "...", "holdState": "...", "results": [{ "answerRef": "text:...",
            "similarityPct": 72, "matchedSources": [...], "state": "complete" }], "anomalyFlags": [] }
   ```
4. As the learner, read your own summary — grader-only detail is withheld (FR-008, SC-005):
   ```
   GET /v1/submissions/{submissionId}/integrity-summary
   → 200 { "monitored": false, "originalityChecked": true, "outcome": "under_review" }
   # no matchedSources, no per-source breakdown, no other learner's data
   ```
5. Because similarity (72) ≥ threshold (60) and `holdFlagged` is on, auto-grade is gated:
   ```
   POST /v1/grading/submissions/{submissionId}/auto-grade   (019)
   → 409 integrity.held   # IntegrityGatePort refused (FR-009/014)
   ```
6. Grader acknowledges the report, then grading proceeds:
   ```
   POST /v1/submissions/{submissionId}/integrity-report/acknowledge   (Idempotency-Key: <uuid>)
   → 200 { "holdState": "acknowledged", ... }   # writes integrity.report.acknowledged audit
   POST /v1/grading/submissions/{submissionId}/auto-grade
   → 200 { ...graded... }
   ```

## Negative paths
- **Consent-absent monitored start (FR-007/SC-006):** with `monitoringRequired: true` and no
  `proctoring_capture` consent recorded, `POST /v1/assessments/{id}/integrity/monitored-session` →
  `403 consent.proctoring_required`; the learner is told why and no webcam/identity capture occurs.
- **Provider unavailable, fail-closed (FR-014):** make the fake originality provider return
  `state: "incomplete"`; the result is recorded `incomplete` (never dropped), `originalityState` is
  `incomplete`, and under the default `fail_closed` stance the report is `held` (auto-grade refused).
- **Tenant isolation (FR-010/SC-004):** reading the report/policy/summary under a different organization
  returns `404` — no cross-org visibility; a peer corpus (`external_plus_peer`) never matches another
  org's submissions.
- **Learner cannot see grader detail (SC-005):** `GET .../integrity-report` as the assessed learner →
  `403`; only `.../integrity-summary` is permitted.

## Idempotency / cross-module check
- **One report under re-runs (FR-011/SC-008):** re-enqueue the originality job (or re-run
  `runOriginality`) up to 5 times for the same submission → still exactly one `IntegrityReport`, one
  `OriginalityResult` per `answerRef`, no duplicate/conflicting rows (the `@@unique` keys back the upsert).
- **019 gate:** with no hold, `auto-grade` proceeds normally; with a held report it returns
  `409 integrity.held` until acknowledged — confirming `IntegrityGateAdapter` is bound into grading via
  `IntegrityGatePort` (dependency inverted, like 016's `CompletionPort`).
