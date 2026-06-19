# Contracts: Learning Paths & Programs — REST routes

**Feature ID:** `051-learning-paths-programs`

All routes are versioned under `/v1`. Authenticated routes require a valid access token
(`JwtAuthGuard`) and derive the organization and account from the principal (`{ accountId, tenantId,
role }`). The public credential-verification route is unauthenticated and rate-limited. Authoring and
lifecycle routes are authorized in the application layer via `PolicyService.canManageResource` (program
author/owner or org-admin; super-admin anywhere). OpenAPI tag: `programs`. Non-idempotent POSTs accept
an `Idempotency-Key` header (Art. X). On a validation failure the global `ValidationPipe` returns `422`.

## Authoring

### Create a program
```
POST /v1/programs
```
Creates a draft program scoped to the author's organization.
- **Auth:** program author / org-admin (`canManageResource`).
- **Request body:** `{ "title": string, "description"?: string }`.
- **Headers:** `Idempotency-Key` (recommended).
- **Success:** `201 Created` with the `ProgramView` (`{ id, title, description, lifecycleState:
  "draft", ownerId, publishedAt: null }`).
- **Errors:** `403` not allowed to author (`ForbiddenError`); `422` validation.

### Update program metadata
```
PATCH /v1/programs/{programId}
```
- **Auth:** author / org-admin.
- **Request body:** `{ "title"?: string, "description"?: string }`.
- **Success:** `200 OK` with `ProgramView`.
- **Errors:** `403`; `404` program not found (`ProgramNotFoundError`); `422`.

### Set ordered members (with optional flags)
```
PUT /v1/programs/{programId}/members
```
Replaces the program's ordered member set while it is a draft (add/reorder/remove in one call).
- **Auth:** author / org-admin.
- **Request body:** `{ "members": [{ "courseId": string, "required"?: boolean }] }` — order is the array
  order (positions are assigned gap-free; duplicates rejected); `required` defaults to `true`.
- **Success:** `200 OK` with `ProgramView` including the resolved members
  (`[{ courseId, position, required }]`).
- **Errors:** `403`; `404` program not found; `409` a member course is not published / belongs to
  another organization (`MemberNotEligibleError`); `409` editing a published program's membership
  (`ProgramNotDraftError`); `422` duplicate course id.

### Set cross-course prerequisites
```
PUT /v1/programs/{programId}/prerequisites
```
Replaces the program's prerequisite edge set.
- **Auth:** author / org-admin.
- **Request body:** `{ "prerequisites": [{ "courseId": string, "requiresCourseId": string }] }` — both
  endpoints must be members; the resulting graph must be acyclic.
- **Success:** `200 OK` with `ProgramView` including the prerequisite edges.
- **Errors:** `403`; `404` program not found; `409` the edge set forms a cycle
  (`PrerequisiteCycleError`); `422` an endpoint is not a member (`NonMemberPrerequisiteError`).

### Set competency map
```
PUT /v1/programs/{programId}/competencies
```
- **Auth:** author / org-admin.
- **Request body:** `{ "competencies": [{ "name": string, "courseIds": string[] }] }` — each
  `courseId` must be a member.
- **Success:** `200 OK` with `ProgramView` including competencies.
- **Errors:** `403`; `404`; `422` a mapped course is not a member.

### Publish a program
```
POST /v1/programs/{programId}/publish
```
Transitions draft → published; emits `ProgramPublished` exactly once.
- **Auth:** author / org-admin.
- **Headers:** `Idempotency-Key` (recommended).
- **Success:** `200 OK` with `ProgramView` (`lifecycleState: "published"`, `publishedAt` set).
  Idempotent — re-publishing an already-published program is a no-op and emits no second event.
- **Errors:** `403`; `404`; `409` required-content rule unmet — no title or no member course
  (`ProgramNotPublishableError`, body names the unmet requirements).

### Unpublish a program
```
POST /v1/programs/{programId}/unpublish
```
- **Auth:** author / org-admin.
- **Success:** `200 OK` with `ProgramView` (`lifecycleState: "draft"`). Idempotent.
- **Errors:** `403`; `404`.

## Learner

### Enroll in a program
```
POST /v1/programs/{programId}/enroll
```
Creates (idempotently) the learner's program enrollment and **lazily** grants per-course access to every
currently-unlocked member via the per-course access authority (015) — a still-gated member is never
granted (FR-007).
- **Auth:** authenticated learner (self-enroll).
- **Headers:** `Idempotency-Key` (recommended).
- **Request body:** none.
- **Success:** `200 OK` with the `ProgramEnrollmentView` (`{ id, programId, status: "active",
  enrolledAt }`). Re-enrolling returns the same active enrollment (no duplicate, SC-005).
- **Errors:** `403` program not available to the learner / different organization
  (`ProgramNotEnrollableError`); `404` program not found.

### Read own program progress
```
GET /v1/programs/{programId}/progress
```
Returns the learner's computed `ProgramProgress`, composed on read from the 034 completion latch set over
the program's current required member set.
- **Auth:** authenticated learner (own progress only).
- **Success:** `200 OK`:
```json
{
  "percentage": 50,
  "completedRequired": 1,
  "totalRequired": 2,
  "nextCourseId": "<courseId>",
  "earnedCompetencyIds": ["<competencyId>"]
}
```
- **Errors:** `403` not enrolled (`ProgramForbiddenError`); `404` program not found. *(Never exceeds 100
  and reflects the current member set, even immediately after a course is added/removed — FR-010/018.)*

### List my program credentials
```
GET /v1/me/program-credentials
```
- **Auth:** authenticated learner.
- **Success:** `200 OK` with `[{ id, programId, serial, issuedAt }]` (issued-desc).
- **Errors:** `401` missing/invalid token.

## Public

### Verify a program credential
```
GET /v1/program-credentials/verify?serial={serial}
```
Public, unauthenticated, rate-limited (`@RateLimit(30, 60)`). Returns a minimal, non-PII payload; an
unknown serial returns only `{ "valid": false }` (non-enumerable).
- **Success:** `200 OK` `{ "valid": true, "programId": "<id>", "issuedAt": "<iso>" }` for a known
  serial; `{ "valid": false }` otherwise.
- **Errors:** `429` rate limit exceeded.

## Internal contracts (non-HTTP)

- **`ProgramPublished`** event — outbox envelope `aggregateType: 'Program'`, `aggregateId: <programId>`,
  `tenantId`, payload `{ programId }`. Single owner; consumed by catalog/search + notifications.
- **`ProgramCompleted`** event — outbox envelope `aggregateType: 'ProgramCredential'`, `aggregateId:
  <credentialId>`, `tenantId`, payload `{ programId, learnerId, credentialId, completedAt }`. Single
  owner; consumed by notifications/gamification.
- **`CourseCompleted` consumer** (034 → this module) — a single `apps/worker` subscriber: for each
  program whose member set contains the completed course (`program_member (tenant_id, course_id)` index),
  recompute the learner's standing, grant newly-unlocked members via `EnrollmentsService.enroll`, and run
  `evaluateCompletion` (issue the credential + emit `ProgramCompleted` if the required set is now
  complete). Effectively-once via `runOnce`. Exactly one subscriber owns this side of `CourseCompleted`
  for programs (it does not replace the certificate/gamification fan-out, Art. XIV).
- **`CourseLookupAdapter`** — `isPublished(tenantId, courseId)` / `sameTenant(tenantId, courseId)` over
  011 courses, used for member validation (FR-002).
- **`CourseCompletionAdapter`** — `completedCourseIds(tenantId, learnerId): Promise<Set<string>>` over
  034's `CourseCompletion` latch, the single source of "course done" (FR-009).
- **`EnrollmentGrantAdapter`** — wraps `EnrollmentsService.enroll(actor, courseId, learnerId)` so every
  per-course grant flows through 015's authority (FR-007).
- **Config:** the `CourseCompleted` relay interval (003 default 1s); the public-verify rate limit
  (30/60); idempotency-key TTL (platform default).

## Deferred (not in this release)
- A paginated program catalog / discovery / "my programs" list (owned by the catalog feature consuming
  `ProgramPublished`).
- A program-credential **revoke**/expiry route (FR-018 makes the spanning credential permanent).
- A branded credential document download route (the program credential's PDF/QR, mirroring 020's deferred
  document work).
