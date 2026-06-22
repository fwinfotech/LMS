# Phase 1 Data Model: Attendance & Participation Tracking

**Additive only.** No existing model is rewritten. New models attach to feature-002
`Meeting` and feature-004 `MediaSession` (the session), reuse feature-001's
`AuditActorType`, mirror the existing `resolvedIdentityKey` (`'acct:<id>' | 'guest:<id>'`)
identity convention, and carry `organizationId` as the tenant boundary on every row. Source
records this feature **derives from** (003 `LobbyArrival`, 004 `ParticipantMediaState`, 007
`BreakoutMembership`/`BreakoutEvent`) are **read, never modified**. The migration is
`013_attendance`; non-declarative append-only guards go in
`prisma/migrations-extra/append_only.sql`. Run via
`pnpm --filter @repo/database migrate:dev -- --name 013_attendance`.

---

## Enums (additive)

```prisma
/// Feature 013 — the server-evaluated attendance verdict (FR-010). The DERIVED verdict is
/// computed from the segment-sum credited duration vs. the completion rule; an optional host
/// override produces the EFFECTIVE verdict. PRESENT = the configured minimum is met (inclusive
/// boundary); PARTIAL = >0 presence but below the minimum; ABSENT = zero presence (no-show).
enum AttendanceVerdict {
  PRESENT
  PARTIAL
  ABSENT
}

/// Feature 013 — a certificate's validity (FR-024/FR-026). ISSUED = genuinely issued and live;
/// REVOKED = revoked by a permitted actor (verifies as not-valid; the issuance record persists).
enum CertificateStatus {
  ISSUED
  REVOKED
}
```

---

## Model: `AttendanceSegment` (append-only) — the segment-sum source (R1, US1)

One **present interval** for one identity in one session. Append-only (no in-band
update/delete; closed by setting `endedAt` exactly once on the open row). Written by the
`AttendanceSegmentRecorder` (bound to 004's `PRESENCE_SEGMENT_PORT`) for **main-room**
presence; **breakout** segments are derived from `BreakoutEvent` at derivation time and are
NOT stored here (they are computed, keeping this ledger the single media-presence truth). The
segment-sum is `Σ(endedAt − startedAt)` over a participant's segments, normalized to the union.

```prisma
model AttendanceSegment {
  id             String @id @default(uuid())
  organizationId String // tenant boundary
  mediaSessionId String // the 004 session this presence belongs to
  meetingId      String // denormalized for per-meeting/date-range report queries

  // Resolved identity (001) — mirrors ParticipantMediaState; exactly one id column is set.
  resolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>' — the de-dup/reconcile key
  accountId           String? // member participant
  guestIdentityId     String? // guest participant (001 GuestIdentity)
  participantId       String? // ParticipantMediaState.id at open (convenience; key is authoritative)

  source    String   @default("MAIN") // 'MAIN' (R1 ledger). Breakout time is derived, not stored here.
  startedAt DateTime // segment open (first CONNECTED, or reconnect)
  endedAt   DateTime? // segment close (clean leave / sweeper drop); null = still open (live)
  closeReason String? // 'LEAVE' | 'DROPPED' | null while open — PII-free

  createdAt DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])

  @@index([organizationId, mediaSessionId, resolvedIdentityKey]) // per-participant segment scan (derivation)
  @@index([organizationId, meetingId]) // per-meeting/date-range derivation
  @@index([mediaSessionId, endedAt]) // the one OPEN segment per identity (close-guard lookup)
}
```

**Append-only enforcement** (`append_only.sql`): a `BEFORE UPDATE` trigger rejects any update
that changes a *closed* segment (where `OLD.endedAt IS NOT NULL`), and rejects any `DELETE` —
mirroring the existing `audit_log`/`consent_record` triggers. The single open→closed transition
(`endedAt`/`closeReason` set once while `OLD.endedAt IS NULL`) is permitted. Reconnect creates a
**new** segment row (never reopens a closed one), so the ledger is strictly append-only.

---

## Model: `AttendanceRecord` — the per-participant derived record (US1/US2/US3)

The atom reports, exports, and certificates act on. **One per `(mediaSession, identity)`**
(idempotent re-derivation upserts this row). Holds the derived segments' summary + the
verdict + the optional override + the participation score. Derived from presence/admission/
breakout records so it reconciles; tenant-scoped.

```prisma
model AttendanceRecord {
  id             String @id @default(uuid())
  organizationId String // tenant boundary
  mediaSessionId String // the 004 session
  meetingId      String // denormalized for per-meeting/date-range report queries
  occurrenceId   String? // per-occurrence scope when the session was per-occurrence

  // Resolved identity (001) — exactly one id column is set; displayName as joined (attribution).
  resolvedIdentityKey String
  accountId           String?
  guestIdentityId     String?
  displayName         String // claimed name as joined (for the report/certificate)

  // Derived presence summary (R-duration) — the credited total is the segment-sum (NOT wall-clock).
  creditedDurationSec Int      @default(0) // Σ present segments (main-room + breakout), union-normalized
  firstJoinAt         DateTime? // earliest segment start; null = never connected (no-show)
  lastLeaveAt         DateTime? // latest segment end (or null while live)
  segmentCount        Int      @default(0) // number of present intervals (continuity signal)
  breakoutDurationSec Int      @default(0) // portion of the credited total spent in breakouts (explainability)

  // Effective-session-length basis (R2) — recorded so the percentage verdict is reproducible.
  effectiveLengthSec   Int     @default(0)
  effectiveLengthBasis String  @default("SCHEDULED") // 'ACTUAL' | 'SCHEDULED'

  // Descriptive flags (FR-007) — relative to session start/end with grace/margin.
  lateJoin   Boolean @default(false)
  earlyLeave Boolean @default(false)

  // Completion-rule verdict (FR-010/FR-012) — the DERIVED verdict + which rule produced it.
  derivedVerdict   AttendanceVerdict @default(ABSENT)
  appliedRuleSource String           @default("SAFE_DEFAULT_ANY_PRESENCE") // 'TEMPLATE'|'ORG_DEFAULT'|'SAFE_DEFAULT_ANY_PRESENCE'
  appliedMinMinutes Int?             // the rule in effect (snapshot for explainability); null = not set
  appliedMinPercent Int?

  // Host-verified override (FR-014..FR-017) — the EFFECTIVE verdict = override ?? derived.
  overrideVerdict     AttendanceVerdict? // null = no override (effective = derived)
  priorDerivedVerdict AttendanceVerdict? // the derived verdict at override time (transparency)
  overrideByAccountId String?            // the acting host
  overrideAt          DateTime?
  overrideReason      String?            // optional, PII-light free text

  // Participation score (FR-018) — bounded, non-content, explainable; null when not computed.
  participationScore Int?  // 0..100 (bounded)
  scoreInputs        Json? // PII-free inputs that produced it (proportionPresent, continuity, joinedBreakout)

  finalizedAt   DateTime? // set when the session's attendance was finalized (the 011-verdict gate reads this)
  derivedAt     DateTime  @default(now()) // last (re-)derivation time (reconciliation marker)
  correlationId String    // the finalize/derive correlation id (Article XIII)
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id])
  certificate  Certificate? // 1:1 — the certificate issued to this subject for this session (if any)

  @@unique([mediaSessionId, resolvedIdentityKey]) // one record per identity per session (idempotent re-derivation)
  @@index([organizationId, meetingId]) // per-meeting report
  @@index([organizationId, occurrenceId]) // per-occurrence report
  @@index([organizationId, derivedVerdict]) // verdict filters
  @@index([accountId])
  @@index([guestIdentityId])
}
```

> **Effective verdict** is computed (`overrideVerdict ?? derivedVerdict`) — not a stored column —
> so an override and a later re-derivation can never disagree with the persisted truth. The
> mapper projects `effectiveVerdict` onto the DTO.

---

## Model: `Certificate` — the verifiable, idempotent completion certificate (US5/US6)

Issued only to a subject whose **effective verdict is PRESENT**. **Idempotent per
`(organizationId, mediaSessionId, subjectKey)`** (unique). Stores only the **sha256 hash** of
the opaque verify token (the raw token is returned once at issuance + embedded in the QR/link).
Revocation flips `status` (the issuance record persists).

```prisma
model Certificate {
  id             String @id @default(uuid())
  organizationId String // tenant boundary
  mediaSessionId String // the 004 session certified
  meetingId      String // denormalized for the report + per-meeting queries
  attendanceRecordId String @unique // 1:1 with the AttendanceRecord it certifies (FK below)

  // Subject (as issued) — exactly one id column is set; subjectKey mirrors resolvedIdentityKey.
  subjectKey         String  // 'acct:<id>' | 'guest:<id>'
  subjectAccountId   String?
  subjectGuestId     String?
  subjectDisplayName String  // the name AS ISSUED (what verification returns)

  // Verifiable details (FR-024) — facts only, no content.
  criteriaMet Json     // PII-free snapshot: { minMinutes?, minPercent?, creditedMinutes, effectiveMinutes }
  issuedAt    DateTime @default(now())

  // Verification (R5) — store ONLY the token hash (the 008 access-token rule); re-verify server-side.
  verifyTokenHash String            @unique // sha256(rawToken) hex
  status          CertificateStatus @default(ISSUED)

  // Revocation (FR-026) — attributed; the issuance record persists.
  revokedAt          DateTime?
  revokedByAccountId String?
  revokeReason       String?

  issuedByActorType AuditActorType // ACCOUNT | SYSTEM (who ran issuance)
  issuedByAccountId String?
  correlationId     String         // the issuance correlation id (Article XIII)
  createdAt         DateTime       @default(now())
  updatedAt         DateTime       @updatedAt

  organization     Organization     @relation(fields: [organizationId], references: [id])
  attendanceRecord AttendanceRecord @relation(fields: [attendanceRecordId], references: [id], onDelete: Cascade)

  @@unique([organizationId, mediaSessionId, subjectKey]) // idempotent: one identity per subject+session
  @@index([organizationId, meetingId]) // per-meeting/report
  @@index([status]) // revoked scans
  @@index([subjectAccountId])
  @@index([subjectGuestId])
}
```

**Append-only-ish enforcement** (`append_only.sql`): a `BEFORE UPDATE` trigger forbids changing
the immutable issuance facts (`mediaSessionId`, `subjectKey`, `verifyTokenHash`, `issuedAt`,
`criteriaMet`) and forbids `DELETE` — only the revocation columns (`status`→`REVOKED`,
`revokedAt`, `revokedByAccountId`, `revokeReason`) may transition. So issuance + revocation are
both retained (the trail shows issued-then-revoked), and a certificate identity can never be
silently re-minted.

---

## Model: `AttendanceExport` — the audit-of-export trail (US4, C4)

A lightweight record of each export generation (the artifact bytes are returned inline, not
persisted). Complements the `attendance.exported` audit event with a queryable
"who exported what scope when" row (mirrors the recording/file access-event precedent).

```prisma
model AttendanceExport {
  id             String @id @default(uuid())
  organizationId String // tenant boundary

  scope        String   // 'SESSION' | 'DATE_RANGE'
  meetingId    String?  // set for SESSION / single-meeting scope
  mediaSessionId String? // set for SESSION scope
  rangeFrom    DateTime? // set for DATE_RANGE
  rangeTo      DateTime?
  filterParticipantKey String? // optional participant filter applied
  format       String   // 'CSV' | 'PDF'
  rowCount     Int      @default(0) // rows in the produced artifact (0 = valid empty)

  exportedByAccountId String   // the acting viewer
  correlationId       String   // Article XIII
  createdAt           DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])

  @@index([organizationId, createdAt(sort: Desc)]) // the export history
  @@index([organizationId, meetingId])
}
```

---

## `Organization` back-relations (additive — append to the existing model)

```prisma
  // Feature 013 back-relations (additive) — attendance & participation tracking.
  attendanceSegments  AttendanceSegment[]
  attendanceRecords   AttendanceRecord[]
  certificates        Certificate[]
  attendanceExports   AttendanceExport[]
```

> `MediaSession` gains no required back-relation (the attendance models reference it by id, as
> `Recording`/`BreakoutSession` queries already do via the raw client — avoids forcing a 004
> model edit). The session-timeline correlation is via the audit event `targetType:
> 'MediaSession'`, not a Prisma relation.

---

## Derivation algorithm (reference — implemented in `attendance-derivation.service.ts`)

For a `MediaSession`, for each distinct `resolvedIdentityKey` seen across `AttendanceSegment`
(main-room), `BreakoutEvent` (breakout placement intervals), and `LobbyArrival` (admitted-but-
never-connected → no-show):
1. Build **main-room intervals** from `AttendanceSegment` (`startedAt`→`endedAt`; open segments
   bounded by `MediaSession.endedAt` or `now`).
2. Build **breakout intervals** from `BreakoutEvent` for that identity. A breakout interval
   **opens** on a per-participant placement *into* a room — `ASSIGNED` / `MOVED` (with a
   non-null `targetRoomId`) / `OBSERVER_JOINED`, each of which carries the
   `targetResolvedIdentityKey` — and **closes** on the matching per-participant departure —
   `MOVED` *out* (back to main / another room) / `OBSERVER_LEFT` — **or** on a session-level
   `RETURNED_ALL`. Note two **session-level fan-out** events that have **no**
   `targetResolvedIdentityKey` and so are NOT keyed per identity: `RETURNED_ALL` (everyone
   returned at once) is applied as the close boundary for **every** identity then in a breakout;
   `AUTO_ASSIGNED` is only a **summary** event (`newValue.placements`) — its per-participant
   placements already arrive as the accompanying per-participant `ASSIGNED`/`MOVED` events emitted
   by the shared membership write, so `AUTO_ASSIGNED` is **not** consumed separately (doing so
   would double-count). Open breakout intervals are bounded by `MediaSession.endedAt` or `now`,
   as for main-room segments.
3. **Union-normalize** all intervals (sort by start, merge overlapping/contiguous) →
   `creditedDurationSec = Σ(merged)`; `firstJoinAt`/`lastLeaveAt` = min start / max end;
   `breakoutDurationSec` = breakout portion of the merged total.
4. Compute `effectiveLengthSec`/`effectiveLengthBasis` (R2); compute `lateJoin`/`earlyLeave`
   (grace/margin from env).
5. `derivedVerdict` = `completion-rule.evaluator(creditedDurationSec, effectiveLengthSec, rule)`
   (R3); `participationScore` = `participation-score(...)` (non-content).
6. **Upsert** the `AttendanceRecord` (unique `(mediaSessionId, resolvedIdentityKey)`),
   **preserving** any existing override (R4 — never clear `overrideVerdict`).
An identity present only in `LobbyArrival` (admitted, no segment) → a zero-duration ABSENT
record (no-show). Re-running yields the identical row set (idempotent / reconciling).

---

## Tenant scoping & isolation (Articles VI/VII)

- Every model carries `organizationId`; every admin read/write goes through
  `TenantPrismaService` (`@OrgScoped`) so the tenant filter is applied at the data-access layer.
- Session-scoped + participant-self reads resolve the org from the verified session token; a
  mismatch → 404.
- The **public** certificate verify resolves a certificate by `verifyTokenHash` only and returns
  solely its non-sensitive details — it never lists or joins to other org data.
- A foreign `:orgId`/`:id`/`mediaSessionId` → 404 (indistinguishable from nonexistent).

## Indexing rationale (summary)

- `AttendanceSegment`: per-participant scan (derivation), per-meeting/date-range derivation, and
  the one-open-segment close-guard.
- `AttendanceRecord`: per-meeting + per-occurrence report, verdict filter, identity lookups; the
  unique key gives idempotent re-derivation.
- `Certificate`: the idempotency unique key, per-meeting report, revoked scans, subject lookups;
  `verifyTokenHash` unique for O(1) public verify.
- `AttendanceExport`: the export-history descending scan + per-meeting.
