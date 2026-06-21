# Phase 0 Research: EDUCATION Courses, Cohorts & Enrollment (037)

This documents the key design decisions taken in the SHIPPED feature 037 — each with the rationale and the alternative rejected — drawn from `plan.md` and the merged code under `apps/api/src/courses`. No `NEEDS CLARIFICATION` remains. The feature is an EDUCATION layer ABOVE a single 002 meeting: a `Course` (reusable curriculum), a `Cohort` (a scheduled run), `CohortSession`s (each a meeting), `Enrollment`s (the roster), and an append-only `CohortCompletion` derived from real 013 attendance — and ONLY THEN a completion certificate extending 013.

Conventions reused from the scaffold (so they are not rediscovered):

- The 034 BookingModule is the SIBLING-module template: a new owned module that reuses 002 meeting minting via a singleton minter, an idempotent + capacity-bounded + FIFO-waitlist roster, and HOST own-scope. 037 mirrors it.
- The 013 AttendanceModule owns attendance derivation (`AttendanceRecord.derivedVerdict`/`overrideVerdict`, the effective verdict = `override ?? derived`) and the public certificate (`CertificateService` + the `@Public` `/verify/certificates/:token` surface, the raw token stored only as its hash).
- Authorization: global `AuthGuard` → `PermissionsGuard` (`@RequirePermission` against `ROLE_PERMISSIONS`, `@OrgScoped` binds `:orgId`). Default-deny: a non-`@Public` route with no granted permission → 403.
- Audit emission: typed `*-events.ts` constructors + a `*_ACTIONS` registry in `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must spread the registry or an emit throws "Unknown audit action". Secrets/PII are structurally excluded.
- Request-scope discipline: a SINGLETON helper must never inject a request-scoped service; minting from a singleton is done with the raw `PRISMA` client inside the caller's transaction.

---

## R1 — REUSE-vs-NEW: a NEW owned `CoursesModule`, reusing 013/002/011 — not an extension

**Decision.** A NEW owned `CoursesModule` (`apps/api/src/courses`, a 034 BookingModule sibling) owns the genuinely new EDUCATION constructs (Course / Cohort / CohortSession / Enrollment / CohortCompletion). It REUSES — by importing the owning modules, not by editing them:
- `AttendanceModule` (additive export of `CertificateService` + `AttendanceService`) for attendance derivation + certificate minting;
- `MeetingsModule`'s exported singleton `JoinLinksService` for cohort-session meeting minting;
- `RbacModule` (`TenantPrismaService` + `@OrgScoped` + `@RequirePermission`), `AuthModule`, `AuditModule`.

All imports are ONE-WAY (`courses → { rbac, auth, audit, meetings, attendance }`); none import `CoursesModule`, so the graph stays acyclic. (Feature 039 InteropModule later imports `CoursesModule` to reuse `CoursesAdminService.enroll` — also one-way.)

**Rationale.** Course/cohort/enrollment/completion are new domain objects, not variations of attendance or booking — a new module is the honest home. Importing the owners (rather than extending them in place) keeps 013/002 unchanged and the dependency graph acyclic (Article XI/VI). The `CoursesModule` exports only `CoursesAdminService` (the seam 039 reuses).

**Alternative rejected.** Extending `AttendanceModule` in place — rejected: it would conflate a per-session attendance record with a multi-session cohort completion and entangle two features' lifecycles; the additive export of `CertificateService` is the minimal, non-invasive reuse.

---

## R2 — Completion is SERVER-AUTHORITATIVE and DERIVED from real 013 attendance (FR-004)

**Decision.** `CohortCompletionService.finalize` derives each ENROLLED learner's `PASSED|FAILED` outcome SERVER-SIDE from real 013 `AttendanceRecord` rows across the cohort's session meetings. It counts, per `resolvedIdentityKey`, the number of DISTINCT session meetings in which the learner was effective-PRESENT (`effective = overrideVerdict ?? derivedVerdict`, the 013 mapper precedent — a meeting counts once even with N media sessions), then applies the pure `evaluateCompletion(sessionsTotal, sessionsAttended, rule)`. A client can never supply or override the outcome; there is no body field for it.

**Rationale.** Article X (server-authoritative). The completion fact must be defensible (accreditation), so it is computed from the same attendance records the 013 reports/certificates already trust, not asserted. Reusing the effective-verdict rule (`override ?? derived`) keeps a host's audited 013 override flowing through to completion automatically.

**Alternative rejected.** Letting an instructor mark a learner "completed" directly — rejected: it would make the immutable completion fact a manual claim, defeating the defensibility the feature exists for. Host correction lives upstream as an audited 013 attendance override, which the derivation reads.

---

## R3 — A PURE completion-rule evaluator + a precedence reader (Article X / XVII)

**Decision.** The rule semantics live in a PURE, I/O-free `cohort-completion-rule.evaluator.ts` (`evaluateCompletion`): PASSED iff EVERY configured minimum is met (inclusive `≥`) — `sessionsAttended ≥ minSessionsAttended` AND `attendancePercent ≥ minAttendancePercent` (logical AND); the SAFE DEFAULT (no minima) is "every session attended" (`attended === total AND total > 0`); a cohort with ZERO sessions can never PASS. The rule VALUE is resolved by `cohort-completion-rule.reader.ts` (`resolveCohortCompletionRule`) with precedence `COHORT_TEMPLATE → COURSE_RULE → SAFE_DEFAULT_ALL_SESSIONS`; both stored snapshots are Zod-parsed (`CompletionRuleSchema`, `.strict().partial()`) and a malformed/empty snapshot falls back to the next level (never throws).

**Rationale.** Keeping the threshold/boundary/combination math pure makes it unit-testable in isolation (the 013 `evaluateVerdict` precedent) and reproducible (same inputs → same outcome). The snapshots are external/serialized Json, so they are validated with Zod at the boundary (Article XVII) — a corrupt rule degrades safely to the default, it never errors the finalize.

**Alternative rejected.** Inlining the rule in the service with the DB read — rejected: it would couple the deterministic semantics to I/O and make the boundary/combination cases hard to test; the pure evaluator + the separate reader split the concern cleanly.

---

## R4 — The request-scope trap: a SINGLETON `CohortSessionMinter` (FR-010)

**Decision.** A cohort session's 002 `Meeting` + a single `MeetingOccurrence` + HOST/PARTICIPANT join links are minted by the SINGLETON `CohortSessionMinter`, which calls the exported singleton `JoinLinksService.issue` against the raw `PRISMA` client INSIDE the `CoursesAdminService.addCohortSession` transaction. The request-scoped `CoursesAdminService` NEVER injects the request-scoped `MeetingsService`.

**Rationale.** Injecting a request-scoped provider into (or being injected from) a singleton breaks Nest's scope discipline. The booking `BookingMeetingMinter` / 002 materialization-sweeper precedent shows the only safe pattern: a singleton helper minting directly via raw Prisma in the caller's transaction. The cohort's `instructorAccountId` is the host; the meeting + occurrence + links are atomic with the `CohortSession` row + its audit event.

**Alternative rejected.** Injecting `MeetingsService` into `CoursesAdminService` — rejected: the request-scope trap (and it would re-validate against a request actor the minter does not need). The singleton minter is the established workaround.

---

## R5 — Idempotency mechanism: unique keys + P2002-reuse + append-only

**Decision.** Three idempotency points, all `@@unique` + caught-`P2002`-reuse:
- **Course/Cohort create:** `@@unique([organizationId, slug])` → a duplicate slug is **409 COURSE_CONFLICT** (`mapConflict`).
- **Enrollment:** `@@unique([cohortId, resolvedIdentityKey])` → a re-enroll returns the standing row; a racing insert catches P2002 and reuses the winner (FR-001).
- **CohortCompletion:** `@@unique([cohortId, resolvedIdentityKey])` + the append-only trigger → re-finalize REUSES the existing row (the first finalize is authoritative); a racing finalize catches P2002 and reuses (FR-006).
- **Completion certificate:** gated on `CohortCompletion.certificateId` — a re-issue returns the standing certificate id (mints nothing); the one-time NULL → value linkage is set in the issuance transaction (FR-005).

**Rationale.** Article XII (idempotent, safe retry). A unique constraint + a caught P2002 is the repo's standard idempotency primitive (003/013/034); the certificate gate is a deterministic state check (a `certificateId` already set ⇒ nothing to mint).

**Alternative rejected.** A separate idempotency-key table or a request hash — rejected: the natural domain keys (`(org, slug)`, `(cohort, identity)`) are the idempotency keys, and the append-only trigger backs the completion's immutability — no extra ledger is needed.

---

## R6 — NO-CERTIFICATE-BEFORE-COMPLETION; reuse the 013 Certificate (FR-005/FR-011)

**Decision.** `CohortCompletionCertificateService.issue` enforces: a completion certificate is issuable ONLY for a `CohortCompletion` with `outcome === 'PASSED'` and `certificateId == null`. A non-PASSED completion → **409 COMPLETION_NOT_PASSED**; an already-certified completion returns its standing certificate (mints nothing). It REUSES 013 `CertificateService.issueCompletionCertificate` (the raw token returned ONCE, stored only as its hash; the UNCHANGED `@Public` `/verify/certificates/:token` surface), anchoring the certificate to a REPRESENTATIVE effective-PRESENT, as-yet-uncertified `AttendanceRecord` of the learner in one of the cohort's sessions (the `Certificate.attendanceRecordId` 1:1). The certificate carries the credit value + grade + optional expiry on its `criteriaMet` (`kind: 'COHORT_COMPLETION'`); the `CohortCompletion.certificateId` is set in the SAME transaction.

**Rationale.** A completion certificate is the public, defensible artifact — gating it behind a PASSED, append-only completion (FR-005) means a cert is never minted ahead of the attendance evidence. Reusing the 013 Certificate (no new certificate table) makes a completion certificate verify IDENTICALLY to a per-session one on the unchanged public surface (FR-011).

**Alternative rejected.** A new completion-certificate table + verify surface — rejected: it would duplicate the 013 verify/revoke machinery and split the verifier's trust anchor; extending the 013 Certificate (an additive back-relation) is the minimal reuse.

---

## R7 — Append-only completion FACT: a column-level trigger, not strict append-only (FR-006)

**Decision.** `CohortCompletion` (`@@map("cohort_completion")`) is protected by a COLUMN-LEVEL trigger (`cohort_completion_immutable_fact()`, the 013/016 `certificate_immutable_issuance()` precedent — NOT strict `audit_append_only`): it refuses every DELETE, refuses any UPDATE that changes a FACT column (`cohortId` / `resolvedIdentityKey` / `outcome` / `derivation` / `creditValue` / `grade` / `finalizedAt`), and permits exactly ONE forward `certificateId` linkage (NULL → value, never changed/cleared). The other four models are deliberately MUTABLE and untriggered. Revocation lives on the linked 013 `Certificate` (whose issuance fact persists).

**Rationale.** A strict append-only trigger would forbid the one legitimate forward `certificateId` set the issuance needs. The column-level guard makes the completion fact immutable WHILE allowing the single NULL → value cert linkage (FR-005/FR-006) — the certificate-issuance precedent exactly.

**Alternative rejected.** Strict `audit_append_only` (no UPDATE at all) — rejected: it would block setting `certificateId` at issuance, forcing the linkage onto a side table; the column-level guard is precisely scoped.

---

## R8 — Default-deny + HOST own-scope; new domain RBAC (FR-008)

**Decision.** Two new permissions mirror `attendance:read`/`attendance:manage` (NOT privileged, no MFA gate): `course:read` (OWNER/ADMIN/AUDITOR + HOST own-scope; non-mutating) and `course:manage` (OWNER/ADMIN + HOST own-scope; in `MUTATING_PERMISSIONS`). The whole admin surface is `@OrgScoped` + `@RequirePermission`; default-deny means a non-holder (e.g. PARTICIPANT) → 403. The AUDITOR holds `course:read` only (read-only invariant). A HOST is confined at the service layer to cohorts where `instructorAccountId === actor.accountId` (`cohortOwnScope`); a foreign cohort → 404 (own-scope isolation, indistinguishable from nonexistent). Courses themselves are org-wide reads (the cohort is the own-scope unit).

**Rationale.** Article VI/VII. Reusing the attendance permission shape (own-scope HOST, read-only AUDITOR, not MFA-gated) keeps the matrix uniform and the `rbac.test.ts` `EXPECTED_MATRIX` extension mechanical. Own-scope at the service layer (not just the guard) is required because the guard authorizes the permission but the cohort's instructor binding is per-row.

**Alternative rejected.** Reusing `attendance:*` or making courses MFA-privileged — rejected: courses are a distinct domain (a clean permission boundary for the matrix + audit), and the attendance/booking precedent is non-privileged manage.

---

## R9 — No `@Public` learner-self-service plane in this slice

**Decision.** The entire surface is staff-managed under `/orgs/:orgId/courses/...` with `@OrgScoped` + `@RequirePermission`. There is NO `@Public` learner-self-enroll or self-completion endpoint; enrollment is performed by an instructor/admin on a learner's behalf (account or guest display-name). Every `CourseEvents.*` constructor is therefore ACCOUNT-actor (no @Public-actor branch).

**Rationale.** The shipped slice scopes to the staff control plane; a learner self-service surface is a flagged follow-up (spec Non-goals). Keeping every action account-driven simplifies the audit catalog (one actor shape) and the authorization (one guard chain).

**Alternative rejected.** A `@Public` learner enroll surface now — rejected: explicitly deferred; it would require a separate guard/identity path that the slice does not need.

---

## R10 — Audit emission for every state change (FR-009)

**Decision.** `COURSE_ACTIONS` (11 actions) in `@repo/shared/src/audit.ts` + typed PII-free constructors in `courses-events.ts`, spread into `AuditRecorder.KNOWN_ACTIONS`. Actions: `course.created|published|archived`, `cohort.created|session_added`, `enrollment.enrolled|waitlisted|withdrawn|promoted`, `completion.finalized|certificate_issued`. Each constructor's payload carries only ids / outcomes / counts / a credit value / a grade label — NEVER a learner's PII beyond a display-name-free identity key, NEVER a raw verify token. Where a state change runs in a transaction, the audit write joins the same `tx` (no unaudited path).

**Rationale.** Article XIV + FR-009. The typed-constructor + registry + KNOWN_ACTIONS pattern is the repo standard; the `courses-audit-catalog.spec.ts` proves the constructors produce EXACTLY the catalog (no over- or under-auditing) and that no payload carries a forbidden key.

**Alternative rejected.** Best-effort post-commit audit or a separate course-audit table — rejected: a crash between commit and audit would leave an unaudited action, and a parallel store breaks the single 009 hash-chained log; in-tx emit through the unchanged `AuditRecorder` is mandatory.

---

## R11 — Naming, error codes, DTO/validation conventions

**Decision.** Reuse the repo conventions verbatim. Error codes added to `apps/api/src/common/error-codes.ts`: `COURSE_NOT_FOUND` (404, tenant + own-scope isolation), `COURSE_CONFLICT` (409, duplicate slug / invalid lifecycle transition), `COHORT_FULL` (409, capacity with no waitlist), `COMPLETION_NOT_PASSED` (409, NO-CERTIFICATE-BEFORE-COMPLETION). Existing `PERMISSION_DENIED` (403), `VALIDATION_FAILED` (400) reused. Owned endpoints use class-validator DTOs under the global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform) with explicit `@ApiProperty({ type })` (the no-decorator-metadata gotcha). The stored completion-rule Json snapshots are Zod-parsed at finalize (external-payload rule). Routes: `/orgs/{orgId}/courses/...` with `@OrgScoped`.

**Rationale.** Consistency with 001–036 keeps the contract uniform and the gates green; a foreign id collapses to a single `COURSE_NOT_FOUND` so cross-org/own-scope is indistinguishable from nonexistent (Article VII).

**Alternative rejected.** A bespoke error shape or a non-`/orgs/{orgId}` prefix — rejected: it would break the established client contract and the `@OrgScoped` binding.
