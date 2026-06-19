# Quickstart: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards`

Demonstrates the slice end-to-end: import a SCORM package and watch it become a playable lesson, run it
(resume → complete → score) proving idempotent completion/score write-back, register and launch an LTI 1.3
tool and receive its AGS score, and exercise the negative / tenant-isolation / fail-closed paths.

## Prerequisites
- A running `apps/api` and `apps/worker` against local Postgres + Redis (see the run-full-stack-locally
  memory; the worker must be up for the `content.package.import` job).
- A published course with a section (012) owned by an instructor, an enrolled learner (015), and the
  gradebook (017) / grading (019) modules available for score write-back.
- A small SCORM 1.2 sample `.zip` (a single-SCO `imsmanifest.xml`) and an LTI 1.3 reference tool
  (issuer/clientId/jwks) for the launch demo.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- content-standards
# the async import job + LTI signing live in the worker
pnpm --filter @repo/worker test -- content-standards
# or run the whole gate (typecheck + lint + build + unit + integration + invariants)
pnpm gate
```
The integration suite (`apps/api/src/modules/content-standards/content-standards.integration.test.ts`) and
the invariant suite (`content-standards.invariant.test.ts`) run against `TEST_DATABASE_URL` and are
skipped when no test DB is configured.

## Demo over HTTP
Authenticate as the instructor (obtain an access token via `/v1/auth/login`) and set
`Authorization` / `X-Org-Id` as usual.

### A — Import a SCORM package and make it a lesson
1. Register the import (returns a signed upload; bytes never proxy through the API):
   ```
   POST /v1/courses/{courseId}/content-packages
   Idempotency-Key: <uuid>
   { "filename": "course.zip", "contentType": "application/zip", "sizeBytes": 5242880, "standardHint": "scorm" }
   → 202 { "packageId": "...", "state": "processing", "upload": { "url": "...", "fields": {...} } }
   ```
2. Upload the bytes directly to the returned signed URL, then let the worker job run (scan → manifest
   parse → asset extract). Poll:
   ```
   GET /v1/content-packages/{packageId}
   → 200 { "packageId": "...", "state": "ready", "lessonId": "...", "rejectReason": null }
   ```
   The package now appears as a `scorm` block on a playable lesson (FR-001/005, SC-001).

### B — Run it as a learner (resume, complete, score)
Authenticate as the enrolled learner.
3. Open the package (creates/resumes the attempt session):
   ```
   GET /v1/lessons/{lessonId}/package-session
   → 200 { "packageId": "...", "standard": "scorm_12", "entryHref": "...",
           "signedAssetBaseUrl": "...", "session": { "location": null, "suspendData": null } }
   ```
4. Commit partial progress, then leave and re-open — resume returns the saved bookmark (SC-004):
   ```
   PUT /v1/package-sessions/{sessionId}/runtime
   { "completionStatus": "incomplete", "location": "page-3", "suspendData": "<blob>" }
   → 200 { ..., "location": "page-3" }
   GET /v1/lessons/{lessonId}/package-session   → 200 { "session": { "location": "page-3", ... } }
   ```
5. Commit completion + score — progress (016) and grade (019) update exactly once:
   ```
   PUT /v1/package-sessions/{sessionId}/runtime
   { "completionStatus": "completed", "successStatus": "passed", "scoreScaled": 0.92 }
   → 200 { "completionStatus": "completed", "scoreScaled": "0.9200" }
   ```
6. Re-send the same completion/score (simulates a runtime replay) — idempotent, no duplicate:
   ```
   PUT /v1/package-sessions/{sessionId}/runtime   { ...same... }
   → 200   # no second LessonCompleted, no second grade; ScoreLine (org, attempt, item) is a no-op (SC-002)
   ```

### C — Register and launch an LTI 1.3 tool, receive a score
Authenticate as the org-admin to register, then the instructor to place.
7. Register the tool and place it (auto-creates the bound gradebook item since AGS is enabled — D11):
   ```
   POST /v1/external-tools
   Idempotency-Key: <uuid>
   { "issuer": "...", "clientId": "...", "loginUrl": "...", "launchUrl": "...",
     "jwksUrl": "...", "agsEnabled": true }
   → 201 { "id": "<toolId>", ... }

   POST /v1/courses/{courseId}/lessons/{lessonId}/tool-placements
   Idempotency-Key: <uuid>
   { "toolId": "<toolId>" }
   → 201 { "placementId": "...", "resourceLinkId": "...", "gradebookItemId": "..." }
   ```
8. As the learner, launch (OIDC login → signed `id_token` asserts identity/role/context to the tool):
   ```
   GET /v1/lti/login?placementId=...   → 302 to the tool's loginUrl (state + nonce issued)
   POST /v1/lti/launch                 → signed id_token to the tool; ToolLaunch → launched
   ```
9. The tool returns a score via AGS — written to the bound item exactly once (FR-013, SC-003):
   ```
   POST /v1/lti/ags/line-items/{lineItemId}/scores
   { "userId": "...", "scoreGiven": 9, "scoreMaximum": 10, "activityProgress": "Completed" }
   → 200   # grade recorded with no manual entry; replay is a no-op
   ```

## Negative paths
- Import a malformed / oversized / wrong-type / AV-infected package → import resolves
  `state: "rejected"` with a machine-readable `rejectReason`; **no playable lesson** is created
  (FR-003, SC-005).
- Import into a course the actor does not own → `403` (`PackageForbiddenError`).
- Commit runtime to a session the learner does not own → `403`; malformed runtime payload → `422`
  (rejected, nothing written — SC-007).
- LTI launch / AGS score / xAPI statement that fails identity/signature validation → `403`/`401`/`422`,
  `ToolLaunch` marked `rejected`, **nothing written to progress or grades** (FR-014, SC-007).
- AGS score for an activity **not** bound to exactly one gradebook item → `409` `ScoreUnboundError`,
  rejected and recorded — never silently dropped (fail-closed — FR-016, SC-007).

## Tenant-isolation check
- A package/session/tool/launch/score read under a different organization returns 404/empty — zero
  cross-org access across the suite (FR-015, SC-006). The runtime/LRS/AGS endpoints derive `tenantId` from
  the authenticated launch/session, never from a client-supplied id.

## Cross-module check
- After step 5, 016 progress for the package's lesson shows it completed (the same `LessonCompleted` signal
  certificates (020) gate on), and 019 shows the score against the bound gradebook item — both written via
  the existing native paths, exactly once.
