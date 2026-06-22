# Requirements Checklist: EDUCATION Courses, Cohorts & Enrollment (037)

**Purpose**: Map every functional requirement (FR) + success criterion (SC) in [spec.md](../spec.md) to its SHIPPED status and the safety-invariant test(s) that prove it. This is a reverse-documentation checklist: the feature is already built + merged to `main`; every row is **DONE / shipped**.
**Feature**: [spec.md](../spec.md) · **Implementation**: `apps/api/src/courses` · **Schema**: `packages/database/prisma/schema.prisma` (models `course`/`cohort`/`cohort_session`/`enrollment`/`cohort_completion`).

## Spec quality (validated against the shipped code)

- [x] No `[NEEDS CLARIFICATION]` markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] All acceptance scenarios are defined (US1–US6)
- [x] Edge cases identified (capacity overflow, waitlist, withdraw-promote, FAILED → no cert, append-only, tenant/own-scope)
- [x] Scope clearly bounded (Non-goals: @Cron auto-completion sweeper, EDUCATION template seed, learner self-service + notifications, live SFU)
- [x] All FRs map to a user story + at least one proving test

## Functional requirements → status + proving test

| FR | Requirement (abridged) | Status | Where shipped | Proving test (loudly-named invariant) |
| --- | --- | --- | --- | --- |
| FR-001 | Enrollment IDEMPOTENT per `(cohort, identity)` — re-enroll is a no-op, no duplicate | DONE | `Enrollment @@unique([cohortId, resolvedIdentityKey])`; `CoursesAdminService.enroll` (existing-row reuse + P2002 catch) | `courses-enrollment.e2e.spec.ts` → **ENROLLMENT-IDEMPOTENT** ("enrolling the same learner twice yields one row") |
| FR-002 | Enrollment CAPACITY-BOUNDED — ENROLLED ≤ `Cohort.capacity`; overflow → WAITLISTED FIFO or 409 COHORT_FULL | DONE | `CoursesAdminService.enroll` (in-tx count vs capacity; `WAITLISTED`/`COHORT_FULL`) | **CAPACITY-BOUNDED** ("an enroll over capacity with no waitlist → 409 COHORT_FULL") + **WAITLIST-FIFO-PROMOTE** (over-capacity → WAITLISTED) |
| FR-003 | A withdraw promotes the FIFO waitlist head, audited | DONE | `CoursesAdminService.withdraw` → `promoteWaitlistHead` (lowest `waitlistPosition`); `enrollment.promoted` | **WAITLIST-FIFO-PROMOTE** ("a withdraw promotes the FIFO head" — promoted row asserted ENROLLED, `waitlistPosition` null) |
| FR-004 | Cohort completion SERVER-AUTHORITATIVE + DERIVED from real 013 attendance; a client can never assert it | DONE | `CohortCompletionService.finalize` + `presentSessionCountByIdentity` (effective `override ?? derived`) + pure `evaluateCompletion`; no request field for outcome | **NO-CERTIFICATE-BEFORE-COMPLETION** (no attendance → FAILED; seeded effective-PRESENT → PASSED) + `cohort-completion-rule.evaluator.test.ts` (same-inputs-same-outcome) |
| FR-005 | NO-CERTIFICATE-BEFORE-COMPLETION — cert issuable ONLY for outcome=PASSED + no prior cert; re-issue mints nothing | DONE | `CohortCompletionCertificateService.issue` (409 `COMPLETION_NOT_PASSED` unless PASSED; idempotent on `certificateId`) | **NO-CERTIFICATE-BEFORE-COMPLETION** (FAILED → 409 COMPLETION_NOT_PASSED, `certificateId` null; PASSED → 201; re-issue → same id) |
| FR-006 | The completion record is APPEND-ONLY (no_update/no_delete); revocation lives on the 013 Certificate | DONE | `cohort_completion_immutable_fact()` trigger (`migrations-extra/append_only.sql`); `@@unique([cohortId, resolvedIdentityKey])` reuse | **COMPLETION-APPEND-ONLY** ("a CohortCompletion refuses an outcome UPDATE and a DELETE") |
| FR-007 | Tenant-isolated — every row carries `organizationId`; admin queries via `TenantPrismaService`; foreign org/id → NOT_FOUND | DONE | All five models carry `organizationId` + `TENANT_OWNED_MODELS`; `CoursesAdminService` over `tenantPrisma.tenant.*`; `requireCourse`/`requireCohort` → `COURSE_NOT_FOUND` | **TENANT-ISOLATED** ("org B cannot read or manage org A's cohort → 404") |
| FR-008 | Default-deny on every admin surface; AUDITOR read-only; HOST own-scope (`Cohort.instructorAccountId`) | DONE | `@RequirePermission('course:read'|'course:manage')`; `cohortOwnScope` (HOST → own only); RBAC matrix | **DEFAULT-DENY** (PARTICIPANT 403; AUDITOR reads, manage 403) + **HOST-OWN-SCOPE** (foreign instructor's cohort → 404) |
| FR-009 | Every state change is audited (`course.*`/`cohort.*`/`enrollment.*`/`completion.*`), PII-free, no verify token | DONE | `courses-events.ts` typed constructors + `COURSE_ACTIONS` (11) spread into `AuditRecorder.KNOWN_ACTIONS`; in-tx emit | `courses-audit-catalog.spec.ts` (every action produced by a constructor; EXACTLY the catalog; no forbidden key; ACCOUNT actor) |
| FR-010 | Cohort sessions are 002 meetings minted via the SINGLETON `JoinLinksService` outside request scope | DONE | `CohortSessionMinter` (singleton) → `JoinLinksService.issue` in-tx; `CoursesAdminService` never injects `MeetingsService` | **NO-CERTIFICATE-BEFORE-COMPLETION** / `addSession` helper asserts a real `meetingId` is minted (201) |
| FR-011 | A completion certificate carries credit + derived grade + optional expiry; verifiable via the UNCHANGED 013 `/verify/certificates/:token` | DONE | `CohortCompletionCertificateService.issue` (`criteriaMet.kind = COHORT_COMPLETION`; reuses `CertificateService.issueCompletionCertificate`); `certificateExpiresAt = finalizedAt + Course.certificateExpiryDays` | **NO-CERTIFICATE-BEFORE-COMPLETION** (creditValue 10 + expiry carried; `verifyUrl` → `GET /verify/certificates/{token}` returns 200) |

## Success criteria → status

| SC (from spec Success criteria) | Status | Evidence |
| --- | --- | --- |
| Idempotent enroll | DONE | **ENROLLMENT-IDEMPOTENT** (one row; second create returns the same id) |
| Capacity-bounded enroll | DONE | **CAPACITY-BOUNDED** (409 COHORT_FULL; ENROLLED count stays at capacity) |
| FIFO waitlist promotion | DONE | **WAITLIST-FIFO-PROMOTE** (head promoted to ENROLLED on withdraw) |
| Tenant + default-deny | DONE | **TENANT-ISOLATED** + **DEFAULT-DENY** + **HOST-OWN-SCOPE** |
| Attendance-derived PASSED/FAILED | DONE | **NO-CERTIFICATE-BEFORE-COMPLETION** (no attendance → FAILED; seeded PRESENT → PASSED) + evaluator unit test |
| Append-only completion | DONE | **COMPLETION-APPEND-ONLY** (UPDATE + DELETE refused by trigger) |
| NO-CERTIFICATE-BEFORE-COMPLETION | DONE | **NO-CERTIFICATE-BEFORE-COMPLETION** (FAILED → 409; PASSED → 201; idempotent re-issue) |
| Audit coverage | DONE | `courses-audit-catalog.spec.ts` (catalog completeness, PII-free) |
| Full gate (typecheck/lint/test/build) + openapi + api-client regenerated | DONE | merged to `main` under the standing gate; contract re-emitted (`openapi.json` + committed `packages/api-client/src/schema.ts`) |

## Notes

- The completion-rule math (threshold / inclusive boundary / AND-combination / SAFE_DEFAULT all-sessions / zero-sessions-never-pass) is proven separately in the PURE `apps/api/src/courses/cohort-completion-rule.evaluator.test.ts` (the 013 `evaluateVerdict` precedent), keeping the deterministic semantics testable in isolation.
- The e2e suite seeds attendance directly at the DB layer (a `MediaSession` + effective-PRESENT `AttendanceRecord` rows on the cohort session's minted meeting) so the completion derivation runs over REAL 013 rows without driving the full media-join flow; unique keys per test (`randomUUID`), the shared DB is never reset.
- Tenant-isolation is additionally covered by the cross-cutting 041 `ISOLATION_MATRIX` backstop (`apps/api/test/tenant-isolation-matrix.spec.ts`) for any org-scoped course surface added later.
- Flagged follow-ups (NOT in this slice, per spec Non-goals): a `@Cron` auto-completion sweeper gated on `COURSE_COMPLETION_SWEEP_ENABLED`, an EDUCATION template seed, learner self-service + enrollment/completion notifications, and live SFU media.
