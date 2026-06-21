# Data Model: Meeting Creation & Scheduling (002)

**Date**: 2026-06-11 · **Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md)

**Additive changes only** to `packages/database/prisma/schema.prisma`. Feature 001's models are
untouched except for **one additive column** on `Organization` (`defaultTimezone`, R12) and the
**population of the already-reserved `meetingRef`** fields on `GuestJoinAuthorization` /
`GuestIdentity` (no schema change — feature 001 left those as the seam for this feature, R3).
Generator/datasource blocks stay as-is (Prisma 7, `prisma-client`, ESM output to
`src/generated/prisma`, no `url` in schema).

## Conventions (inherited from feature 001)

- IDs: `String @id @default(uuid())`.
- Timestamps: `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt` where rows mutate.
- All instants are stored UTC (`timestamptz` via Postgres); display conversion is a client concern.
- **Tenant scoping**: every org-owned model carries `organizationId` + relation + leading composite
  index; access goes through `createTenantClient` (research R9 of 001). New models are added to
  `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts`.
- Timezone columns hold an IANA id string (e.g. `Asia/Kolkata`); validated at the DTO boundary.

---

## Enums (new)

```prisma
enum MeetingType {
  INSTANT
  SCHEDULED
  RECURRING
}

enum MeetingStatus {
  SCHEDULED
  STARTED
  ENDED
  CANCELLED
}

enum OccurrenceStatus {
  SCHEDULED
  STARTED
  ENDED
  CANCELLED
  SKIPPED          // single-occurrence skip exception (FR-014)
}

enum JoinLinkRole {
  HOST             // confers host privileges (FR-017)
  PARTICIPANT      // low-friction, never host controls (FR-017)
}

enum RecurrenceFreq {
  DAILY
  WEEKLY
  MONTHLY
}

enum ReminderState {
  PENDING
  FIRED
  CANCELLED
  SKIPPED          // due time already past at config, or occurrence passed (FR-037)
}

enum ReminderChannel {
  EMAIL            // SMS later (feature 016); channel intent only — delivery is 016
}
```

---

## Models (new)

### Meeting — session definition; unit of audit & access control (FR-005, FR-006)

```prisma
model Meeting {
  id                   String        @id @default(uuid())
  organizationId       String                                   // tenant boundary (FR-006)
  type                 MeetingType
  status               MeetingStatus @default(SCHEDULED)
  title                String
  timezone             String                                   // IANA id; source of truth (R2/C3)
  durationMinutes      Int                                      // positive; validated (FR-004)
  hostAccountId        String                                   // the practitioner who owns it (FR-005)
  createdByAccountId   String                                   // actor; differs from host when delegated (FR-027)
  admissionPolicy      String        @default("WAITING_ROOM")   // default value handed to feature 003 (Out-of-scope note)
  recordingDefault     Boolean       @default(false)            // default handed to feature 008
  layoutMode           String        @default("DEFAULT")        // default handed to feature 004
  templateId           String?                                  // reference to feature-011 template (R10/C8)
  appliedTemplateConfig Json?                                   // snapshot of resolved defaults at creation (FR-030)
  requiredSteps        String[]      @default([])               // template-declared required steps, recorded not enforced (FR-031)
  cancelledAt          DateTime?
  startedAt            DateTime?                                 // set when INSTANT created or SCHEDULED started
  endedAt              DateTime?
  createdAt            DateTime      @default(now())
  updatedAt            DateTime      @updatedAt

  organization   Organization      @relation(fields: [organizationId], references: [id])
  recurrenceRule RecurrenceRule?
  occurrences    MeetingOccurrence[]
  joinLinks      JoinLink[]

  @@index([organizationId, status])
  @@index([organizationId, hostAccountId, status])             // HOST own-scope queries (R5)
  @@index([organizationId, createdAt(sort: Desc)])
}
```

State machine (FR-024, R11): `SCHEDULED → STARTED → ENDED`; `SCHEDULED → CANCELLED`;
`STARTED → ENDED | CANCELLED`. INSTANT meetings are created in `STARTED`. Invalid transitions →
409 `INVALID_MEETING_STATE`.

> `admissionPolicy`, `recordingDefault`, `layoutMode` are **default values carried** for downstream
> features (003/008/004). This feature stores them; it does not act on them (spec Out of Scope).

### RecurrenceRule — RFC 5545 pattern for a recurring meeting (FR-011, R1/C1)

```prisma
model RecurrenceRule {
  id             String         @id @default(uuid())
  organizationId String                                       // denormalized for tenant scoping
  meetingId      String         @unique                       // one rule per recurring meeting
  rrule          String                                       // canonical RFC 5545 RRULE string (source of truth for .ics, R8)
  freq           RecurrenceFreq                               // structured mirror for indexing/validation
  interval       Int            @default(1)                   // every N units
  byWeekday      Int[]          @default([])                  // 0=MO..6=SU (weekly BYDAY); empty otherwise
  count          Int?                                         // termination by count (mutually exclusive-ish with until)
  until          DateTime?                                    // termination by end date (UTC instant of last allowed start)
  materializedTo DateTime?                                    // rolling-horizon watermark (R6); null = fully materialized
  createdAt      DateTime       @default(now())
  updatedAt      DateTime       @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id])
  meeting      Meeting      @relation(fields: [meetingId], references: [id], onDelete: Cascade)

  @@index([organizationId])
  @@index([materializedTo])                                   // sweeper scan for horizon extension (R6)
}
```

Validation (FR-004/FR-011): at least one of `count`/`until` may be null (unbounded — bounded by
horizon R6); a rule yielding zero occurrences is rejected (`RECURRENCE_EMPTY`).

### MeetingOccurrence — a single materialized instance (FR-003, FR-012, R2)

```prisma
model MeetingOccurrence {
  id              String           @id @default(uuid())
  organizationId  String                                      // denormalized for tenant scoping
  meetingId       String
  startsAt        DateTime                                    // absolute UTC instant (R2); display converted per attendee
  durationMinutes Int                                         // inherits meeting unless overridden
  timezone        String                                      // inherited meeting tz at materialization (R2)
  status          OccurrenceStatus @default(SCHEDULED)
  sequence        Int                                         // 0-based index within the series (stable ordering)
  isOverride      Boolean          @default(false)            // diverges from series (rescheduled/independently edited) (FR-013)
  originalStartsAt DateTime?                                  // RECURRENCE-ID anchor for overrides/.ics (FR-013, R8)
  cancelledAt     DateTime?
  startedAt       DateTime?
  endedAt         DateTime?
  createdAt       DateTime         @default(now())
  updatedAt       DateTime         @updatedAt

  organization Organization        @relation(fields: [organizationId], references: [id])
  meeting      Meeting             @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  joinLinks    JoinLink[]
  reminders    ReminderScheduleEntry[]

  @@unique([meetingId, originalStartsAt])                     // one occurrence per series slot (idempotent materialization)
  @@index([organizationId, startsAt])
  @@index([meetingId, sequence])
  @@index([status, startsAt])                                 // lifecycle sweeps
}
```

For non-recurring meetings a **single occurrence** is materialized at create (meeting and its
occurrence coincide conceptually — spec Key Entities). `originalStartsAt` equals `startsAt` for
non-overridden occurrences; for overrides it holds the series-computed slot (the RFC 5545
`RECURRENCE-ID`) so a series edit can find/skip it and `.ics` can emit a `RECURRENCE-ID` override
(FR-013, FR-033).

State machine (R11): `SCHEDULED → STARTED → ENDED`; `SCHEDULED → CANCELLED`;
`SCHEDULED → SKIPPED`; `STARTED → ENDED | CANCELLED`.

### JoinLink — role-scoped, time-bounded, revocable join means (FR-017..FR-023, R3/C2)

```prisma
model JoinLink {
  id             String       @id @default(uuid())
  organizationId String
  meetingId      String
  occurrenceId   String?                                      // per-occurrence scope for recurring (default, FR-021); null = whole meeting
  role           JoinLinkRole
  tokenHash      String       @unique                         // SHA-256 of the signed token; raw token only in the shared link
  validFrom      DateTime                                     // window open (R7): scheduledStart - 15m
  validUntil     DateTime                                     // window close (R7): scheduledEnd + 15m grace
  revokedAt      DateTime?                                    // immediate invalidation on cancel (FR-023)
  createdByAccountId String
  createdAt      DateTime     @default(now())

  organization Organization       @relation(fields: [organizationId], references: [id])
  meeting      Meeting            @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  occurrence   MeetingOccurrence? @relation(fields: [occurrenceId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId])
  @@index([occurrenceId])
}
```

The token itself is a jose JWT (`purpose: 'meeting_host' | 'meeting_participant'`, `mid`, `oid?`,
`org`, `role`, `exp`) signed by the extended `TokenService` (R3). The DB row is **authoritative**
on every use (window + `revokedAt` re-checked), mirroring feature-001 guest authorizations. Storing
`tokenHash` (not the token) matches 001's `Invitation.tokenHash` / `Session.refreshTokenHash`
posture. Participant links resolve a joiner to a **feature-001 `GuestIdentity`** via the existing
`GuestJoinAuthorization` (its `meetingRef` = occurrence/meeting id — R3).

### ReminderScheduleEntry — server-authoritative reminder truth (FR-035..FR-038, R9/C9)

```prisma
model ReminderScheduleEntry {
  id             String          @id @default(uuid())
  organizationId String
  meetingId      String
  occurrenceId   String                                       // reminders are per-occurrence (FR-035, US7-AS4)
  offsetMinutes  Int                                          // minutes before occurrence start (e.g. 1440, 10)
  dueAt          DateTime                                     // absolute UTC instant = occurrence.startsAt - offset (R9)
  channel        ReminderChannel @default(EMAIL)              // channel intent; delivery is feature 016
  recipientScope String          @default("ALL")              // "ALL" | "HOST" | "PARTICIPANTS" — context for 016
  state          ReminderState   @default(PENDING)
  firedAt        DateTime?
  stale          Boolean         @default(false)              // fired late after a missed tick (FR-038)
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  organization Organization      @relation(fields: [organizationId], references: [id])
  occurrence   MeetingOccurrence @relation(fields: [occurrenceId], references: [id], onDelete: Cascade)

  @@unique([occurrenceId, offsetMinutes, channel])            // one reminder per offset/channel/occurrence (idempotent, SC-009)
  @@index([state, dueAt])                                     // sweeper claim: due PENDING rows (R9)
  @@index([organizationId, meetingId])
}
```

Idempotent firing (SC-009): the sweeper claims due `PENDING` rows with `FOR UPDATE SKIP LOCKED` and
transitions each via a guarded `updateMany(where state=PENDING)` so duplicate ticks/restarts never
double-fire. Past-at-config rows are inserted `SKIPPED` (FR-037). The `@@unique` makes
re-materialization safe.

### MeetingDelegation — Assistant-schedules-for-Host grant (FR-027, R5/C5)

```prisma
model MeetingDelegation {
  id                  String    @id @default(uuid())
  organizationId      String
  hostAccountId       String                                  // the practitioner being scheduled for
  assistantAccountId  String                                  // the Assistant granted delegation
  grantedByAccountId  String                                  // Owner/Admin (or Host) who granted it
  revokedAt           DateTime?
  createdAt           DateTime  @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])

  @@unique([organizationId, hostAccountId, assistantAccountId]) // one live grant per (host, assistant)
  @@index([organizationId, assistantAccountId])
  @@index([organizationId, hostAccountId])
}
```

A live (non-revoked) row is required for an Assistant to act for a host; absence ⇒ 403
`DELEGATION_REQUIRED` (audited). `hostAccountId`/`assistantAccountId` reference feature-001 accounts
by id (no FK across to `Account` is required for tenant scoping, but a relation may be added; the
delegation is meaningful only within the org, so membership of both is checked in the service).

---

## Changes to existing feature-001 models (additive only)

### Organization — add default timezone (R12/FR-010)

```prisma
model Organization {
  // ... existing fields unchanged ...
  defaultTimezone String @default("Asia/Kolkata")   // NEW (R12): default tz for new meetings (FR-010)

  // ... existing relations unchanged ...
  meetings           Meeting[]                       // NEW back-relation
  recurrenceRules    RecurrenceRule[]                // NEW back-relation
  occurrences        MeetingOccurrence[]             // NEW back-relation
  joinLinks          JoinLink[]                      // NEW back-relation
  reminderEntries    ReminderScheduleEntry[]         // NEW back-relation
  meetingDelegations MeetingDelegation[]             // NEW back-relation
}
```

This is the only modification to a feature-001 model: one defaulted column + back-relations. No
existing column is altered or removed (Article XVI additive migration).

### GuestJoinAuthorization / GuestIdentity — no schema change

Feature 001 reserved `meetingRef String` on both "opaque until feature 002 adds Meeting FK
(additive)" (schema comments). This feature **populates** `meetingRef` with the
`MeetingOccurrence.id` (recurring) or `Meeting.id` (non-recurring) when issuing a participant join /
creating the backing `GuestJoinAuthorization`. No column changes; the existing guest
identify/resume flow (`apps/api/src/guests/guest.controller.ts`) works unchanged (R3).

---

## Tenant-scoping registration

Add to `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts`:
`Meeting`, `RecurrenceRule`, `MeetingOccurrence`, `JoinLink`, `ReminderScheduleEntry`,
`MeetingDelegation`. Every query against these via `createTenantClient` is forcibly scoped to
`organizationId` (Article VII). System work that is inherently cross-tenant (the materialization
sweeper, the reminder sweeper, public join-link verification) uses the raw client and supplies
`organizationId` explicitly from the row, exactly as feature-001 sweepers do.

---

## Audit event catalog (FR-025, R13) — registered in `packages/shared/src/audit.ts`

New actions (emitted through the existing `AuditRecorder` into the 009-shaped `AuditEvent` table):

| Action | Target | old/new |
|---|---|---|
| `meeting.created` | Meeting | new: {type, title, timezone, hostAccountId, templateId} |
| `meeting.updated` | Meeting | old/new changed fields |
| `meeting.rescheduled` | Meeting/Occurrence | old: {startsAt}, new: {startsAt} |
| `meeting.cancelled` | Meeting | old: {status}, new: {status: CANCELLED} |
| `meeting.started` / `meeting.ended` | Meeting | new: {status} |
| `occurrence.updated` / `occurrence.rescheduled` | MeetingOccurrence | old/new |
| `occurrence.skipped` / `occurrence.cancelled` | MeetingOccurrence | old/new status |
| `series.updated` / `series.cancelled` | Meeting | old/new |
| `joinlink.issued` | JoinLink | new: {role, scope, validUntil} (never the token) |
| `joinlink.revoked` | JoinLink | old: {revokedAt: null}, new: {revokedAt} |
| `reminder.scheduled` | ReminderScheduleEntry | new: {offsetMinutes, dueAt, channel} |
| `reminder.fired` | ReminderScheduleEntry | new: {firedAt, stale} |
| `reminder.skipped` | ReminderScheduleEntry | new: {state: SKIPPED, reason} |
| `delegation.granted` / `delegation.revoked` | MeetingDelegation | new/old |

Payload rule (inherited FR-043): `oldValue`/`newValue` never contain tokens/secrets — the typed
constructors in `apps/api/src/audit/meeting-events.ts` structurally exclude them, and the
`AuditRecorder` `scrub()` is the backstop.

---

## Migration plan (Article XVI — additive only)

1. One additive Prisma migration `pnpm --filter @repo/database migrate:dev -- --name meetings_scheduling`:
   adds the 7 enums, 6 new models, the `Organization.defaultTimezone` column + back-relations, and
   all indexes/unique constraints above.
2. No non-declarative SQL is required for this feature. The append-only/hash-chain triggers for
   `AuditEvent` remain feature 009's deliverable (`prisma/migrations-extra/append_only.sql`); this
   feature adds nothing there.
3. Regenerate the Prisma client (`postinstall`/`prisma generate`) and re-export new types/enums from
   `packages/database/src/index.ts`.
4. Add new branded id helpers in `packages/shared/src/brand.ts` if needed
   (`OccurrenceId`, `JoinLinkId`); `MeetingId` already exists.
