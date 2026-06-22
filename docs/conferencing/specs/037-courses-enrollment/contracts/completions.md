# Contract — Completion & Completion Certificate (037, US4/US5/US6)

Implemented in `apps/api/src/courses/cohort-completion.service.ts` (finalize + list) and `cohort-completion-certificate.service.ts` (issue). Completion is SERVER-AUTHORITATIVE and DERIVED from real 013 attendance; the record is APPEND-ONLY; a completion certificate is issuable ONLY for a PASSED completion and reuses the 013 Certificate + the UNCHANGED `@Public` `/verify/certificates/:token` surface. All routes resolve the cohort/completion under tenant + HOST own-scope; a foreign id → **404 COURSE_NOT_FOUND**.

## POST `/orgs/{orgId}/courses/cohorts/{cohortId}/completions/finalize` — finalize (US4)

- **Permission:** `course:manage`. **Status:** 200. **No request body** (the outcome is server-derived — there is NO field to assert it, FR-004).
- **Behavior:**
  - For every ENROLLED learner, count DISTINCT session meetings in which the learner was effective-PRESENT (`overrideVerdict ?? derivedVerdict === 'PRESENT'`, a meeting counted once) across the cohort's session meetings; apply the pure rule resolved by precedence `COHORT_TEMPLATE → COURSE_RULE → SAFE_DEFAULT_ALL_SESSIONS`.
  - **Append-only upsert (FR-006):** write a `CohortCompletion` per `(cohort, identity)` — an existing row is REUSED (the first finalize is authoritative; the DB trigger forbids any fact UPDATE/DELETE). Each new row carries `creditValue` (= `Course.creditValue` when PASSED, else 0), `grade` (`'PASS'` | null), `certificateExpiresAt` (= `finalizedAt + Course.certificateExpiryDays` when PASSED + configured), and a PII-free `derivation` snapshot.
  - Seals the cohort: `status` → `COMPLETED`, stamps `completionFinalizedAt`. Re-finalize re-derives + re-stamps; the append-only rows are reused.
- **Response — `FinalizeCompletionsResultDto`:** `{ evaluated, passed, failed, items: CohortCompletionDto[] }`.
- **Audit:** `completion.finalized` per new row (outcome + sessionsTotal/sessionsAttended; never PII).

`CohortCompletionDto`: `{ id, cohortId, resolvedIdentityKey, displayName, outcome: "PASSED" | "FAILED", derivation: { sessionsTotal, sessionsAttended, attendancePercent, appliedRuleSource }, creditValue, grade: string | null, certificateExpiresAt: string | null, certificateId: string | null, finalizedAt }`.

## GET `/orgs/{orgId}/courses/cohorts/{cohortId}/completions` — list completions

- **Permission:** `course:read`. **Status:** 200 → `CohortCompletionListDto` `{ items: CohortCompletionDto[] }` (ordered `finalizedAt asc`).

## POST `/orgs/{orgId}/courses/cohorts/{cohortId}/completions/{completionId}/certificate` — issue (US5)

- **Permission:** `course:manage`. **Status:** 201. **No request body.**
- **Behavior (NO-CERTIFICATE-BEFORE-COMPLETION, FR-005):**
  - A non-PASSED completion → **409 COMPLETION_NOT_PASSED** (`certificateId` stays null).
  - An already-certified completion → returns its standing `certificateId` (mints nothing), `verifyUrl: null` (the raw token is shown only once).
  - A PASSED, uncertified completion → mints a 013 `Certificate` (anchored to a representative effective-PRESENT, as-yet-uncertified `AttendanceRecord` of the learner; `criteriaMet.kind = "COHORT_COMPLETION"` carrying credit / grade / expiry / session counts), sets `CohortCompletion.certificateId` ONCE in the SAME transaction, returns the verify URL.
- **Response — `IssueCompletionCertificateResultDto`:** `{ completionId, certificateId, creditValue, grade: string | null, certificateExpiresAt: string | null, verifyUrl: string | null }` (`verifyUrl` present ONLY when newly minted).
- **Errors:** not PASSED → **409 COMPLETION_NOT_PASSED**; no uncertified attended record to anchor → **409 COURSE_CONFLICT**; completion outside tenant + own-scope → **404 COURSE_NOT_FOUND**.
- **Audit:** `completion.certificate_issued` (certificateId + creditValue + grade; NEVER the raw verify token, FR-009/FR-011).

### Verify (the UNCHANGED 013 public surface, FR-011)

- `GET /verify/certificates/{token}` — `@Public()`, no auth. A completion certificate verifies identically to a per-session one (data-minimized payload). The `{token}` is the suffix of the `verifyUrl` returned once at issuance.
