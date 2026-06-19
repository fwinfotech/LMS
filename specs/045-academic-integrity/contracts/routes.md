# Contracts: Academic Integrity — REST routes & internal contracts

**Feature ID:** `045-academic-integrity`

All HTTP routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization and principal from the authenticated user. OpenAPI tag: `integrity`. Authorization is
resource-scoped in the application layer (Art. V): policy + grader routes delegate to 017's
`getForAuthor` (course owner/admin); the learner summary route is own-submission only. New/changed routes
are documented in the OpenAPI 3.1 doc via `@nestjs/swagger`; `@repo/api-client` is regenerated (Art. XI).

## Set / read an assessment's integrity policy (instructor)

```
PUT /v1/assessments/{assessmentId}/integrity-policy
GET /v1/assessments/{assessmentId}/integrity-policy
```

Authoring upserts the per-assessment policy; reading returns it (or the defaults if none set). Course
owner/admin only (delegates to 017 `getForAuthor`, which throws unless owner/admin).

- **Auth:** course owner or org admin.
- **Request body (`PUT`):**

```json
{
  "monitoringRequired": false,
  "originalityEnabled": true,
  "corpus": "external_only",
  "flagSimilarityPct": 80,
  "holdFlagged": true,
  "providerUnavailableStance": "fail_closed"
}
```

- **Success:** `200 OK` with the stored `IntegrityPolicy`.
- **Errors:**
  - `403 Forbidden` — not the course owner/admin (`ForbiddenError`).
  - `404 Not Found` — assessment not found in this tenant.
  - `422 Unprocessable Entity` — validation: `flagSimilarityPct` outside `0..100`, unknown `corpus` /
    `providerUnavailableStance` enum (`ValidationPipe`, `whitelist + forbidNonWhitelisted`).
- **Idempotency:** `PUT` is naturally idempotent (full replace of the 1:1 policy) — no `Idempotency-Key`.

## Start a monitored attempt (learner)

```
POST /v1/assessments/{assessmentId}/integrity/monitored-session
```

Starts a proctored session for the authenticated learner before they take a monitored attempt. Requires
`proctoring_capture` consent when the policy captures personal data; returns the provider session handle
the take surface uses for lockdown.

- **Auth:** enrolled learner (delegates to 017 `getForLearner` for the published+enrolled gate).
- **Request body:** none (path param only).
- **Success:** `201 Created` with `{ sessionRef, lockdown: true, controls: { monitored, originalityChecked } }`
  (the `controls` block also serves pre-attempt disclosure, FR-013).
- **Errors:**
  - `403 Forbidden` — `proctoring_capture` consent absent (`ProctoringConsentRequiredError`, machine code
    `consent.proctoring_required`); the message tells the learner why the monitored attempt cannot start
    (FR-007). Also 403 when not enrolled.
  - `409 Conflict` — monitoring not required by this assessment's policy (`MonitoringNotRequiredError`) or
    a session already started for this attempt (`SessionAlreadyStartedError`).
  - `404 Not Found` — assessment not found / not published.
- **Idempotency:** non-idempotent POST → **`Idempotency-Key` header required** (Art. X); a retried key
  returns the same `sessionRef`.

## View a submission's full integrity report (grader)

```
GET /v1/submissions/{submissionId}/integrity-report
```

Returns the full `IntegrityReportView` for the grader — per-answer similarity, matched-source summary,
anomaly flags, overall risk, hold state. Reachable in one step from the grading view (SC-003).

- **Auth:** course owner/admin for the submission's course (delegates to 017 `getForAuthor` via the
  submission's `assessmentId`).
- **Success:** `200 OK` with `IntegrityReportView`.
- **Errors:** `403 Forbidden` — not authorized to grade; `404 Not Found` — no report yet (still pending)
  or submission not in this tenant.

## View my own integrity summary (learner)

```
GET /v1/submissions/{submissionId}/integrity-summary
```

Returns the `LearnerIntegritySummaryView` — `{ monitored, originalityChecked, outcome }` only. Never
exposes matched sources, per-source breakdown, anomaly evidence, or any other learner's data (FR-008,
SC-005).

- **Auth:** the owning learner only (own-submission check from the principal).
- **Success:** `200 OK` with the summary.
- **Errors:** `403 Forbidden` — not the owning learner; `404 Not Found` — submission not in this tenant.

## Acknowledge a flagged report (grader)

```
POST /v1/submissions/{submissionId}/integrity-report/acknowledge
```

A grader acknowledges a held report so a grade can be finalized (FR-009). Moves `holdState`
`held → acknowledged`; writes an `integrity.report.acknowledged` audit record (FR-012); emits
`IntegrityHoldCleared`.

- **Auth:** course owner/admin.
- **Success:** `200 OK` with the updated `IntegrityReportView`.
- **Errors:** `403 Forbidden` — not authorized; `404 Not Found` — no report; `409 Conflict` — report not
  in a `held` state (`NotHeldError`).
- **Idempotency:** non-idempotent POST → **`Idempotency-Key` required**; a re-ack of an already-acknowledged
  report is a no-op return (no duplicate audit).

## Override an integrity hold (grader)

```
POST /v1/submissions/{submissionId}/integrity-report/override-hold
```

Override the hold to allow finalization without a clean report (e.g. confirmed false positive). Writes an
`integrity.hold.overridden` audit record (FR-012). Body: `{ "reason": "string" }`.

- **Auth:** course owner/admin.
- **Success:** `200 OK` with the updated report.
- **Errors:** `403`/`404` as above; `422` — missing/blank `reason`.
- **Idempotency:** **`Idempotency-Key` required**.

## Internal contracts (non-HTTP)

### Ports (Art. XII — infra/adapters behind interfaces)

- **`ProctoringProviderPort`** (`PROCTORING_PROVIDER`): `startSession(input)`, `fetchSignals(sessionRef)`
  — swappable proctoring vendor (FR-005). Default fake adapter for tests; production adapter reuses 028's
  outbound-HTTP + scoped-credential pattern. Webhook callbacks Zod-validated at the boundary (Art. XVIII).
- **`OriginalityProviderPort`** (`ORIGINALITY_PROVIDER`): `score({ tenantId, content, answerRef, corpus,
  peerCorpusRef? }) → { similarityPct, matchedSources, state }` — swappable originality vendor (FR-006).
  `state: 'complete' | 'incomplete'`; an unavailable provider returns `incomplete` (never throws-away).
- **`IntegrityGatePort`** (`INTEGRITY_GATE`): `assertGradable(tenantId, submissionId)` — **supplied by
  this feature** (`IntegrityGateAdapter`) and **consumed by 019** `GradingService.autoGrade` before
  `applyGrade`. Throws `IntegrityHoldError` (→ 409 `integrity.held`) when the report is `held` (FR-009,
  D5). `manualGrade` is not gated (human-in-the-loop).
- **`PeerCorpusLookupPort`** — returns a tenant-scoped reference to the owning org's prior submissions for
  `external_plus_peer` corpus; structurally cannot return another tenant's data (FR-015, Art. IV).

### Events (transactional outbox, Art. XIV)

- **Consumes `SubmissionReceived`** (018) — this module is its single new subscriber for originality
  enqueue (D1). The worker `OutboxDispatcher` routes it to the integrity subscriber, which enqueues one
  BullMQ originality-check job per checkable answer.
- **Emits `IntegrityReportRaised`** when a report first becomes `held` (consumed by 021 notifications).
- **Emits `IntegrityHoldCleared`** on acknowledge/override.

### Config

- `INTEGRITY_PROCTORING_PROVIDER` / `INTEGRITY_ORIGINALITY_PROVIDER` — adapter selector (default `fake`).
- Provider credentials resolved via 028's scoped-credential store, never in code (Art. V).
- BullMQ queue `integrity.originality` with retry + DLQ; exhausted retries record the result `incomplete`
  and apply the policy stance (FR-014).

## Deferred (not in this release)

- A real production vendor adapter (only fake + ports here).
- A grader "request re-check" endpoint (the job is already idempotent; only the trigger is deferred).
- A learner appeal/contest workflow beyond viewing the summary outcome.
- Live websocket streaming of monitoring signals (pull/callback designed first).
