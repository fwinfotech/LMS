# Contracts: Content Interoperability — REST routes & internal contracts

**Feature ID:** `052-content-standards`

Authenticated instructor/admin routes are versioned under `/v1`, require a valid access token
(`JwtAuthGuard`), and derive the organization + actor from the principal. The SCORM runtime, xAPI LRS, and
LTI launch/callback routes are **untrusted-external boundaries** — every payload is Zod-validated before
the application layer (Art. XVIII). OpenAPI tag: `content-standards`. The OpenAPI 3.1 doc is regenerated
and `@repo/api-client` re-emitted (Art. XI).

## Authoring (instructor / admin)

### Import a content package
```
POST /v1/courses/{courseId}/content-packages
```
Registers a package import for a course the actor owns. The package bytes are uploaded direct-to-storage
via the returned 013 signed upload (bytes never proxy through the API); unpacking/validation runs off the
request path (D2). Returns immediately with a `processing` package.

- **Auth:** course owner / org-admin (`PolicyService.canManageResource`).
- **Headers:** `Idempotency-Key` (required — non-idempotent create).
- **Request:** `{ filename, contentType, sizeBytes, standardHint?: "scorm" | "xapi" }`.
- **Success:** `202 Accepted` — `{ packageId, state: "processing", upload: { url, fields } }`.
- **Errors:** `403` not the course owner (`PackageForbiddenError`); `422` invalid request /
  disallowed type or oversized at registration (`ValidationFailedError`).

### Poll import status
```
GET /v1/content-packages/{packageId}
```
- **Success:** `200 OK` — `ImportStatusView` `{ packageId, state, rejectReason, lessonId }`. A package
  that failed parse/scan returns `state: "rejected"` with a machine-readable `rejectReason`
  (e.g. `manifest_invalid`, `unsupported_standard`, `scan_infected`, `oversized`) (FR-003, SC-005).
- **Errors:** `404` unknown package in this org (`PackageNotFoundError`).

### Register an external tool (LTI 1.3)
```
POST /v1/external-tools
```
- **Auth:** org-admin (`PolicyService.canManageMembers`-class).
- **Headers:** `Idempotency-Key` (required).
- **Request:** `{ issuer, clientId, loginUrl, launchUrl, deepLinkUrl?, jwksUrl, agsEnabled }`.
- **Success:** `201 Created` — the registration view.
- **Errors:** `403` not an admin; `409` `(issuer, clientId)` already registered in this org
  (`ToolAlreadyRegisteredError`); `422` invalid URLs/claims.

### Place a tool into a lesson
```
POST /v1/courses/{courseId}/lessons/{lessonId}/tool-placements
```
- **Auth:** course owner / org-admin.
- **Headers:** `Idempotency-Key` (required).
- **Request:** `{ toolId, gradebookItemId?: string }` (omit `gradebookItemId` to auto-create the bound
  item when the tool declares AGS — D11).
- **Success:** `201 Created` — `{ placementId, resourceLinkId, gradebookItemId? }`. Adds an `lti` block
  to the lesson referencing the placement.
- **Errors:** `403` not the owner; `404` unknown tool/lesson; `422` invalid binding.

### Deep-link a resource (optional content selection)
```
POST /v1/tool-placements/{placementId}/deep-link
```
Begins an LTI Deep Linking request to let the instructor pick a tool resource (FR-012). Returns a signed
deep-link request to redirect the instructor to the tool; the tool POSTs its selection back to the
callback below.
- **Success:** `200 OK` — `{ deepLinkRequestJwt, redirectUrl }`. **Deferred-friendly:** optional; a
  placement works without it.

## Learner runtime & external boundaries (Zod-validated)

### Open an imported package (playable view)
```
GET /v1/lessons/{lessonId}/package-session
```
Returns the learner's resumable `PlayablePackageView` (signed 013 delivery base + resumed
location/suspendData), creating or resuming the `PackageSession` for the attempt (FR-005/006, SC-004).
- **Auth:** enrolled learner (`PolicyService.canAccessEnrolled`).
- **Errors:** `403` not enrolled; `404` package not `ready` / asset not `available` (no playable lesson —
  SC-005).

### Commit SCORM run-time data (resume + completion + score)
```
PUT /v1/package-sessions/{sessionId}/runtime
```
The SCORM API adapter commits run-time elements. **Zod-validated** (`completionStatus`, `successStatus`,
`scoreScaled∈[0,1]`, `location`, `suspendData` bounded). Idempotent — re-committing the same terminal
state writes 016 completion at most once and upserts the `ScoreLine` (D5/D6).
- **Auth:** the owning learner of the session (resource-scoped).
- **Success:** `200 OK` — the updated session.
- **Errors:** `403` not the session owner; `409` session for a closed/rejected package
  (`SessionNotWritableError`); `422` invalid runtime payload (rejected, nothing written — SC-007).

### xAPI Learning Record Store endpoint
```
POST /v1/xapi/statements
```
xAPI content posts statements (FR-007). **Zod-validated** statement shape; auth via the launch-issued LRS
credential; statements stored per-org and folded into the attempt's completion/score (D8).
- **Success:** `200 OK` — `[statementId]`.
- **Errors:** `401` invalid LRS credential; `422` malformed statement (rejected, recorded — SC-007).

### LTI 1.3 OIDC login initiation
```
GET|POST /v1/lti/login
```
Third-party-initiated OIDC login for a tool launch (D7). Issues `state` + `nonce`, persists a
`ToolLaunch` (`initiated`), and redirects to the tool's `loginUrl`.
- **Errors:** `404` unknown placement; `422` invalid login params.

### LTI 1.3 launch (id_token issuance)
```
POST /v1/lti/launch
```
Issues the signed launch `id_token` (RS256) asserting `sub`/`roles`/`context`/`resource_link`/`nonce` to
the tool, scoped to the learner's org (FR-011). Marks the `ToolLaunch` `launched`.
- **Errors:** `403`/`409` launch fails identity or `state`/`nonce` validation → `ToolLaunch` `rejected`,
  nothing written (SC-007); typed `LaunchRejectedError`.

### LTI Deep Linking response callback
```
POST /v1/lti/deep-linking/response
```
Receives the tool's selected content. **Zod-validated**; the JWT is verified against the tool's registered
`jwksUrl` (FR-012). Persists `customClaims`/`resourceLinkId` on the placement.
- **Errors:** `422`/`403` invalid/forged response (rejected).

### LTI AGS score callback
```
POST /v1/lti/ags/line-items/{lineItemId}/scores
```
Accepts a tool-returned score (FR-013). **Zod-validated**; the bearer token / JWT is verified against the
tool's credentials and matched to a real `ToolLaunch`. Upserts a `ScoreLine` keyed
`(org, attempt=launchId, gradebookItem)` and writes back through 019 exactly once (D6).
- **Success:** `200 OK`.
- **Errors:** `401` invalid token; `403` not associated with a real launch (`ScoreUnauthenticatedError`);
  `409` activity not bound to exactly one gradebook item → **rejected and recorded** (`ScoreUnboundError`,
  fail-closed — FR-016, SC-007); `422` malformed score.

## Internal (non-HTTP) contracts

- **`ContentStandardsService` (application):** `importPackage`, `getImportStatus`, `registerTool`,
  `placeTool`, `openSession`, `commitRuntime`, `ingestStatement`, `initiateLaunch`, `issueLaunch`,
  `acceptDeepLink`, `acceptAgsScore`. Pure use cases — no HTTP/SQL/Redis (Art. III).
- **Ports (domain):**
  - `PackageStoragePort` — wraps 013 `MediaService` (register/sign/availability) for package bytes (D2).
  - `ManifestParserPort` — parses + Zod-validates `imsmanifest.xml` / `tincan.xml` into the manifest VO.
  - `CompletionWriteBackPort` — calls 016 `ProgressService.recordCompletion` (the single completion path).
  - `GradeWriteBackPort` — routes a `ScaledScore` through 019's grade path against the bound gradebook
    item; idempotent on `(org, attempt, item)`.
  - `GradebookItemPort` — creates/looks up the 017 gradebook item for auto-binding (D11).
  - `LtiSignerPort` / `JwksVerifierPort` — sign the launch `id_token`; verify tool JWTs (Art. V).
- **Events (003 outbox, Art. XIV):** producer-emits `PackageImported` and `ScoreReturned`; consumes none.
  `LessonCompleted` remains owned by 016 (this slice triggers it via the port, never re-emits it).
- **Jobs (BullMQ, Art. VII):** `content.package.import` — idempotent on `packageId`, retry-safe with DLQ;
  runs on `apps/worker` (download → parse → extract assets → `state: ready` | `rejected`).
- **Config:** LTI platform private key + `kid` (secrets manager, Art. V); max package size; allowed
  package MIME types; `suspendData` size cap; signed-delivery TTL (reuses 013's 15-min default).

## Deferred (not in this release)

- LTI provider/tool role (Lumen launched by a parent platform) — FR-018, D7.
- SCORM/xAPI **export** endpoints — D10.
- Full SCORM 2004 sequencing & navigation routes/state — D9.
- LTI **NRPS** (Names & Roles) and cmi5 endpoints — research follow-ups.
