# Phase 1 — Data Model: EDUCATION Courses, Cohorts & Enrollment (037)

All changes are **additive** to `packages/database/prisma/schema.prisma` (migration `20260620183234_037_courses_enrollment`). **No existing model is altered** except `Organization` (additive back-relations) and `Certificate` (an additive back-relation `cohortCompletion`). The five owned models are a NEW EDUCATION layer ABOVE a single 002 meeting — a sibling of the 034 BookingModule / 013 AttendanceModule, NOT an extension of either. Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), a `createdAt`/`correlationId` pair, snake-case `@@map`, `@@index` leading with `organizationId`.

**Tenant scoping rule (Article VII / FR-007):** every owned model carries `organizationId` and is read/written through the request-scoped `TenantPrismaService` (auto org-filtered at the data-access layer) for the admin control plane — so a foreign `:orgId` or a row outside the org is **NOT_FOUND by construction**. The two attendance-derivation reads (the completion derivation + the certificate-anchor lookup) use the RAW global client scoping by an explicit `organizationId` filter — the documented 013 derivation split, because the source `AttendanceRecord` rows are session-scoped, not course-scoped. All five models are registered in `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS` (catalog-test enforced).

**Own-scope rule (FR-008):** `Cohort.instructorAccountId` is the HOST own-scope key. A HOST sees/manages ONLY cohorts it instructs; OWNER/ADMIN/AUDITOR are org-wide. Own-scope is applied at the service layer (`CoursesAdminService.cohortOwnScope`), and a cohort outside the actor's own-scope is **404** — indistinguishable from nonexistent (the attendance/booking own-scope precedent).

**Append-only rule (Article XVI / FR-006):** `CohortCompletion` (`@@map("cohort_completion")`) is the immutable, attendance-DERIVED completion FACT. A column-level trigger (`cohort_completion_immutable_fact()`, the `certificate_immutable_issuance()` precedent — NOT strict `audit_append_only`) refuses every DELETE, refuses any UPDATE that changes a fact column (`cohortId` / `resolvedIdentityKey` / `outcome` / `derivation` / `creditValue` / `grade` / `finalizedAt`), and permits exactly ONE forward `certificateId` linkage (NULL → value, never changed/cleared). The other four models are deliberately MUTABLE (lifecycle / roster / waitlist) and NOT triggered.

**PII rule (FR-009):** no model stores learner PII beyond a `displayName` label; the identity key is `resolvedIdentityKey` (`acct:<id>` | `guest:<slug>`). No model ever stores a raw certificate verify token (the 013 Certificate stores only the token's hash).

---

## 1. Enums (additive)

```prisma
/// A Course's publication lifecycle (US1). DRAFT → PUBLISHED (cohorts/enrollment open) →
/// ARCHIVED (no new cohorts). Mirrors the MeetingTemplate / LegalAgreement lifecycle precedent.
enum CourseStatus {
  DRAFT
  PUBLISHED
  ARCHIVED
}

/// A Cohort's lifecycle (US2/US4). OPEN (enrollment + sessions) → COMPLETED (the completion was
/// finalized; the immutable run is sealed). Mirrors the Matter OPEN/CLOSED precedent.
enum CohortStatus {
  OPEN
  COMPLETED
}

/// A learner's enrollment state in a cohort (US3). ENROLLED (counts against capacity) →
/// WITHDRAWN (releases a seat, audited); WAITLISTED (FIFO overflow when capacity is full and the
/// cohort has a waitlist) → ENROLLED on promotion. Mirrors the 034 booking/waitlist precedent.
enum EnrollmentStatus {
  ENROLLED
  WAITLISTED
  WITHDRAWN
}

/// A CohortCompletion's derived outcome (US4/FR-004). PASSED (the attendance completion rule was
/// met across the cohort's sessions — a completion certificate is issuable) | FAILED (the rule was
/// not met — NO certificate, FR-005). Server-authoritative; a client can never assert it.
enum CompletionOutcome {
  PASSED
  FAILED
}
```

The DTO wire enums mirror these one-for-one (`dto/courses.dto.ts`: `COURSE_STATUSES`, `COHORT_STATUSES`, `ENROLLMENT_STATUSES`, `COMPLETION_OUTCOMES`).

---

## 2. `Course` — the reusable curriculum shell (FR-001-shaped; US1)

```prisma
model Course {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)

  slug  String // a stable per-org identifier (create idempotent on it; @@unique below)
  title String // a business label for the course (no PII)

  status CourseStatus @default(DRAFT)

  creditValue Int @default(0)        // CE/CPD credits carried onto a completion certificate (US5/FR-011)
  completionRule Json?               // PII-free { minSessionsAttended?, minAttendancePercent? } snapshot
  certificateExpiryDays Int?         // cert validity window in days (null = never expires, FR-011)

  createdByAccountId String           // the instructor/admin who created it (FR-009)
  publishedAt        DateTime?        // set on DRAFT → PUBLISHED
  archivedAt         DateTime?        // set on → ARCHIVED

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  cohorts      Cohort[]

  @@unique([organizationId, slug])
  @@index([organizationId, status, createdAt(sort: Desc)])
  @@map("course")
}
```

- **Role:** the reusable curriculum definition (credit value + completion rule + certificate expiry) that a `Cohort` runs. MUTABLE (title / status lifecycle); no append-only trigger.
- **Invariant — idempotent create:** `@@unique([organizationId, slug])` → a duplicate slug is a **409 COURSE_CONFLICT** (`mapConflict` catches P2002).
- **Invariant — lifecycle:** `publishCourse` is an idempotent no-op when already `PUBLISHED`; an `ARCHIVED` course can never be published (**409 COURSE_CONFLICT**). `archiveCourse` is idempotent.
- **`completionRule`** holds the rule VALUE only; the EVALUATION is the pure `cohort-completion-rule.evaluator.ts` (Article X). A malformed/absent snapshot falls back to the next precedence level at finalize time (Zod-parsed, Article XVII).

---

## 3. `Cohort` — a scheduled run of a course (FR-002/FR-003/FR-008; US2)

```prisma
model Cohort {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  courseId       String // the course this cohort runs

  slug  String
  title String

  status CohortStatus @default(OPEN)

  instructorAccountId String              // the HOST own-scope key (FR-008)

  capacity        Int                     // the max ENROLLED count (> 0, app-validated, FR-002)
  waitlistEnabled Boolean @default(false) // admit FIFO overflow to a waitlist

  completionRule Json?                    // an optional cohort-specific rule (overrides the course rule)
  completionFinalizedAt DateTime?         // set when completion was finalized across the cohort (US4)

  createdByAccountId String

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  course       Course             @relation(fields: [courseId], references: [id], onDelete: Cascade)
  sessions     CohortSession[]
  enrollments  Enrollment[]
  completions  CohortCompletion[]

  @@unique([organizationId, slug])
  @@index([organizationId, courseId, createdAt(sort: Desc)])
  @@index([organizationId, instructorAccountId, status]) // the HOST own-scope roster
  @@map("cohort")
}
```

- **Role:** a scheduled instance of a course owned by an instructor; the own-scope unit. MUTABLE; no append-only trigger.
- **Invariant — own-scope (FR-008):** `instructorAccountId` is the HOST own-scope key. A non-org-wide actor only resolves cohorts where `instructorAccountId === actor.accountId`; otherwise **404** (`requireCohort`). On create, a HOST's `instructorAccountId` is coerced to self; an org-wide role may set it (defaults to the creating actor).
- **Invariant — capacity bound (FR-002):** the ENROLLED count never exceeds `capacity` (`> 0`, DTO `@Min(1)`). Over capacity → `WAITLISTED` (when `waitlistEnabled`) or **409 COHORT_FULL**.
- **Invariant — sealed run:** finalize flips `status` → `COMPLETED` + stamps `completionFinalizedAt`. Sessions can only be added / enrollment only opened while `OPEN` (**409 COURSE_CONFLICT** otherwise).
- `completionRule` (cohort) overrides `Course.completionRule` at finalize (precedence `COHORT_TEMPLATE → COURSE_RULE → SAFE_DEFAULT_ALL_SESSIONS`).

---

## 4. `CohortSession` — a cohort session = a 002 meeting (FR-010; US2)

```prisma
model CohortSession {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  cohortId       String
  meetingId      String // the 002 meeting this session IS (minted via JoinLinksService)

  title    String
  sequence Int    @default(0) // the session's ordinal in the cohort (display order)

  createdByAccountId String
  createdAt          DateTime @default(now())
  correlationId      String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  cohort       Cohort       @relation(fields: [cohortId], references: [id], onDelete: Cascade)

  @@unique([cohortId, meetingId]) // one session row per (cohort, meeting) — add is idempotent
  @@index([organizationId, cohortId, sequence])
  @@map("cohort_session")
}
```

- **Role:** the join row linking a cohort to a 002 `Meeting`. Each session IS a meeting; its `AttendanceRecord` rows feed completion derivation. MUTABLE; no append-only trigger.
- **Invariant — mint outside request scope (FR-010):** the `Meeting` + a single `MeetingOccurrence` + HOST/PARTICIPANT join links are minted by the **singleton** `CohortSessionMinter` (via the exported singleton `JoinLinksService`) inside the service's transaction — never the request-scoped `MeetingsService` (the request-scope trap). The cohort's `instructorAccountId` is the host; `sequence` = the prior session count.

---

## 5. `Enrollment` — a learner in a cohort (FR-001/FR-002/FR-003; US3)

```prisma
model Enrollment {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  cohortId       String

  resolvedIdentityKey String   // 'acct:<id>' | 'guest:<slug>' — the idempotency + capacity key
  accountId           String?  // the enrolled account (null for a guest display-name learner)
  displayName         String   // the learner's display name as enrolled (a label, no other PII)

  status EnrollmentStatus @default(ENROLLED)
  waitlistPosition Int?     // 1-based FIFO position when WAITLISTED; null otherwise

  enrolledByAccountId String   // the instructor/admin who enrolled (FR-009)
  enrolledAt          DateTime  @default(now())
  withdrawnAt         DateTime? // set on → WITHDRAWN
  promotedAt          DateTime? // set on WAITLISTED → ENROLLED promotion

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  cohort       Cohort       @relation(fields: [cohortId], references: [id], onDelete: Cascade)

  @@unique([cohortId, resolvedIdentityKey]) // one enrollment per (cohort, learner) — idempotent
  @@index([organizationId, cohortId, status])
  @@index([organizationId, cohortId, status, waitlistPosition]) // the FIFO waitlist head
  @@index([accountId])
  @@map("enrollment")
}
```

- **Role:** a learner's membership in a cohort run. MUTABLE (status lifecycle + waitlist position); no append-only trigger.
- **Invariant — idempotent (FR-001):** `@@unique([cohortId, resolvedIdentityKey])`. A re-enroll of the same identity returns the standing row (no duplicate); a concurrent racing insert catches **P2002** and reuses the winner. A previously `WITHDRAWN` learner re-enrolling is re-activated under capacity.
- **Invariant — capacity-bounded (FR-002):** the live `status: 'ENROLLED'` count is checked against `Cohort.capacity` inside the enroll transaction. Over capacity → `WAITLISTED` (next `waitlistPosition`) when `waitlistEnabled`, else **409 COHORT_FULL**.
- **Invariant — FIFO promote (FR-003):** withdrawing an `ENROLLED` learner promotes the lowest-`waitlistPosition` `WAITLISTED` head to `ENROLLED` (clears its `waitlistPosition`, stamps `promotedAt`), audited `enrollment.promoted`. Withdrawing a `WITHDRAWN`/`WAITLISTED` learner does not promote. A re-withdraw is an idempotent no-op.
- `resolvedIdentityKey` is derived: `acct:<accountId>` when `accountId` is supplied, else `guest:<slugifyName(displayName)>`.

---

## 6. `CohortCompletion` — the append-only, attendance-derived completion fact (FR-004/FR-005/FR-006; US4/US5)

```prisma
model CohortCompletion {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-007)
  cohortId       String

  resolvedIdentityKey String
  accountId           String?
  displayName         String

  outcome CompletionOutcome // PASSED | FAILED — the server-authoritative derived outcome (FR-004)
  derivation Json           // PII-free { sessionsTotal, sessionsAttended, attendancePercent, appliedRuleSource }

  creditValue Int @default(0) // = Course.creditValue at finalize (0 when FAILED)
  grade String?               // the derived grade label ('PASS' | null); PII-free
  certificateExpiresAt DateTime? // = finalizedAt + Course.certificateExpiryDays; null = never expires

  certificateId String? @unique // the linked 013 Certificate; set ONCE at issuance (FR-005)

  finalizedByAccountId String
  finalizedAt          DateTime @default(now())
  createdAt            DateTime @default(now())
  correlationId        String

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  cohort       Cohort       @relation(fields: [cohortId], references: [id], onDelete: Cascade)
  certificate  Certificate? @relation(fields: [certificateId], references: [id])

  @@unique([cohortId, resolvedIdentityKey]) // one completion per (cohort, learner) — idempotent
  @@index([organizationId, cohortId, outcome])
  @@map("cohort_completion") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role:** the immutable record of one learner's attendance-derived completion in one cohort. **APPEND-ONLY** (the column-level trigger below).
- **Invariant — server-authoritative derivation (FR-004):** `outcome` is computed by the pure evaluator over REAL 013 effective-PRESENT verdicts (`effective = overrideVerdict ?? derivedVerdict`) across the cohort's session meetings. A meeting counts once even with multiple media sessions. A client can never assert it.
- **Invariant — append-only (FR-006):** the `cohort_completion_no_fact_change` trigger (`migrations-extra/append_only.sql`, pasted into the migration tail) refuses ALL DELETE; refuses any UPDATE changing `cohortId` / `resolvedIdentityKey` / `outcome` / `derivation` / `creditValue` / `grade` / `finalizedAt`; permits exactly ONE forward `certificateId` set (NULL → value, never changed/cleared). Re-finalize REUSES the existing `(cohort, identity)` row (the first finalize is authoritative); revocation lives on the linked 013 `Certificate`.
- **Invariant — NO-CERTIFICATE-BEFORE-COMPLETION (FR-005):** `certificateId` is set only by the issuance transaction, only when `outcome === 'PASSED'` and `certificateId == null`. A non-PASSED completion's certificate request → **409 COMPLETION_NOT_PASSED**. `@unique` enforces a 1:1 to the 013 `Certificate`.
- **Invariant — idempotent (FR-006):** `@@unique([cohortId, resolvedIdentityKey])` (P2002 → reuse) guarantees one completion per learner per cohort.

The append-only trigger (DB-enforced, `migrations-extra/append_only.sql`):

```sql
CREATE OR REPLACE FUNCTION cohort_completion_immutable_fact() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CohortCompletion is append-only (feature 037): DELETE refused';
  END IF;
  IF NEW."cohortId"            IS DISTINCT FROM OLD."cohortId"
     OR NEW."resolvedIdentityKey" IS DISTINCT FROM OLD."resolvedIdentityKey"
     OR NEW."outcome"          IS DISTINCT FROM OLD."outcome"
     OR NEW."derivation"       IS DISTINCT FROM OLD."derivation"
     OR NEW."creditValue"      IS DISTINCT FROM OLD."creditValue"
     OR NEW."grade"            IS DISTINCT FROM OLD."grade"
     OR NEW."finalizedAt"      IS DISTINCT FROM OLD."finalizedAt" THEN
    RAISE EXCEPTION 'CohortCompletion facts are immutable (feature 037): UPDATE refused';
  END IF;
  IF OLD."certificateId" IS NOT NULL
     AND NEW."certificateId" IS DISTINCT FROM OLD."certificateId" THEN
    RAISE EXCEPTION 'CohortCompletion certificateId is set once (feature 037): UPDATE refused';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- BEFORE UPDATE OR DELETE ON cohort_completion (bound via a to_regclass DO-block guard).
```

---

## 7. `Organization` + `Certificate` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  courses           Course[]
  cohorts           Cohort[]
  cohortSessions    CohortSession[]
  enrollments       Enrollment[]
  cohortCompletions CohortCompletion[]
}

model Certificate {
  // … existing 013 fields/relations unchanged …
  cohortCompletion CohortCompletion? // a completion certificate's back-link (037)
}
```

No other existing model is touched. The cohort-session → `Meeting` link is by `meetingId` without a back-relation on `Meeting` (queried by `(cohortId, meetingId)`), so 002 is untouched.

---

## 8. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620183234_037_courses_enrollment/migration.sql`.
- The non-declarative append-only trigger for `cohort_completion` is appended to the migration's tail AND recorded in `prisma/migrations-extra/append_only.sql` (the `to_regclass` DO-block guard — no-op until the table exists, binds thereafter; Article XVI).
- All five models are added to `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS` (its catalog test enforces no owned model is omitted from the tenant boundary).
- After the schema change: `pnpm --filter @repo/database migrate:dev`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
