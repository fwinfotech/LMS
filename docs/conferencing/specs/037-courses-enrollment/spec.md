# Feature 037 — EDUCATION Courses, Cohorts & Enrollment

## Summary
An EDUCATION layer ABOVE a single meeting: a Course (reusable curriculum shell with credit value + completion rule), a Cohort (a scheduled run of a course owned by a HOST/instructor), CohortSessions (each IS a 002 meeting), and Enrollments (learners in a cohort — account or guest display-name; idempotent, capacity-bounded, optional FIFO waitlist). Cohort completion DERIVES from real 013 attendance across the cohort's sessions; an append-only CohortCompletion records the derived pass/fail + grade + credit + optional expiry; ONLY THEN may a completion certificate be issued (extends 013 certificates). Strictly distinct from a single meeting's attendance certificate. Mirrors the 034 BookingModule sibling-module pattern.

## User stories
- US1 (instructor/admin): create + publish a Course (title, credit value, completion rule, optional certificate expiry) — course:manage; HOST own-scope.
- US2 (instructor/admin): create a Cohort of a course, set capacity + waitlist, and link/mint cohort sessions (each a 002 meeting with host+participant join links).
- US3 (instructor/admin): manage the roster — enroll a learner (idempotent, capacity-bounded), withdraw, auto-promote the FIFO waitlist on a withdraw.
- US4 (instructor/admin): finalize cohort completion — the server derives PASSED/FAILED per learner from real attendance across the cohort sessions and writes an append-only completion record.
- US5 (instructor/admin): issue completion certificates ONLY for PASSED completions (credit value + grade + optional expiry); the public verify surface (013) confirms a certificate.
- US6 (auditor): read courses/cohorts/rosters/completions (course:read), mutate nothing.

## Functional requirements
- FR-001 Enrollment is IDEMPOTENT per (cohort, learner-identity-key) — a re-enroll is a no-op, no duplicate (Enrollment @@unique([cohortId, resolvedIdentityKey]); P2002 -> reuse).
- FR-002 Enrollment is CAPACITY-BOUNDED — ENROLLED count never exceeds Cohort.capacity (>0); overflow with waitlistEnabled -> WAITLISTED FIFO, else 409 COHORT_FULL.
- FR-003 A withdraw promotes the FIFO waitlist head (the booking promote precedent), audited.
- FR-004 Cohort completion is SERVER-AUTHORITATIVE and DERIVED from real 013 attendance across the cohort's sessions (a pure rule over effective-PRESENT verdicts) — a client can never assert completion.
- FR-005 NO-CERTIFICATE-BEFORE-COMPLETION — a completion certificate is issuable ONLY for a CohortCompletion with outcome=PASSED and no prior certificate; idempotent re-issue mints nothing.
- FR-006 The completion record is APPEND-ONLY (no_update/no_delete trigger) — the immutable completion fact; revocation lives on the linked 013 Certificate (issuance fact persists).
- FR-007 Tenant-isolated — every row carries organizationId; admin queries are tenant-scoped (TenantPrismaService); a foreign org/id is NOT_FOUND by construction.
- FR-008 Default-deny on every admin surface (@RequirePermission course:read|course:manage); AUDITOR read-only; HOST own-scope (Cohort.instructorAccountId) at the service layer.
- FR-009 Every state change is audited (course.*/cohort.*/enrollment.*), PII-free, no verify token, no learner PII beyond a display-name-free id.
- FR-010 Cohort sessions are 002 meetings minted via the singleton JoinLinksService outside request scope — never the request-scoped MeetingsService.
- FR-011 A completion certificate carries the credit value + derived grade + optional expiry (= finalizedAt + Course.certificateExpiryDays); verifiable via the UNCHANGED 013 /verify/certificates/:token surface.

## Non-goals / follow-ups (flagged, not dropped)
- @Cron auto-completion sweeper once all sessions end (manual completion:finalize ships first; flag COURSE_COMPLETION_SWEEP_ENABLED).
- EDUCATION template seed in templates.seed.ts (a course runs on SAFE_DEFAULT_ALL_SESSIONS without it).
- Client-facing enrollment/completion notifications (016/025 NotificationPort, no live-send) and a learner self-service enroll surface.
- Live SFU media (already mock per repo standing decisions — out of scope by construction).

## Success criteria
- Idempotent + capacity-bounded enroll, FIFO waitlist promotion, tenant + default-deny, attendance-derived PASSED/FAILED, append-only completion, NO-CERTIFICATE-BEFORE-COMPLETION, audit coverage — all green; full gate (typecheck/lint/test/build) with openapi + api-client regenerated.