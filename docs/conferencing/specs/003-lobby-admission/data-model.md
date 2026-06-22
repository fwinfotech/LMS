# Data Model: Lobby, Waiting Room & Admission Control (003)

Phase 1 of `/speckit.plan`. **Additive only** (R15): new enums, models, indexes, and back-relations
on existing feature-001/002 models. No existing column is renamed, dropped, or retyped. Source of
truth is the Prisma schema at `packages/database/prisma/schema.prisma`; this document specifies the
block to append and the cross-file edits. Migration:
`pnpm --filter @repo/database migrate:dev -- --name lobby_admission`.

Mapping to spec **Key Entities**: Waiting Arrival → `LobbyArrival`; Room (Lobby) State → `LobbyRoom`;
Admission Policy / Auto-Admit Rule → `AutoAdmitRule`; Pre-Screening Grant → `PreScreeningGrant`;
Intake Summary (reference) → **not stored** (consumed via `IntakeSummaryPort`, R10);
Arrival Notification (intent) → **not stored** (emitted via `LobbyNotificationPort`, R10);
Admission Event → existing `AuditEvent` (R9, extended catalog).

---

## New enums

```prisma
enum LobbyArrivalState {
  WAITING   // held; not connected to the session (FR-001)
  ADMITTED  // admission decided yes; handed off toward media (feature 004, C7)
  DENIED    // refused; needs a fresh explicit approval to return (FR-008/FR-009)
  LEFT      // abandoned the waiting room or swept idle (FR-005, R12)
}

enum LobbyAdmissionKind {
  MANUAL_HOST       // a host admitted (FR-006/FR-007)
  MANUAL_ASSISTANT  // a granted assistant admitted on the host's behalf (FR-019b)
  AUTO_RULE         // an auto-admit rule matched (FR-016) — actor is SYSTEM in audit
  READMISSION       // previously-admitted reconnect within the window (FR-023, C3)
}

enum LobbyDecisionActorType {
  HOST
  ASSISTANT
  OWNER_ADMIN
  SYSTEM            // automatic (rule) admission
}

enum InviteStatus {
  INVITED           // recognized invitee / org member by role (R4)
  UNKNOWN           // valid link-holder, not recognized — and INDETERMINATE→UNKNOWN (FR-018a)
}

enum AutoAdmitOutcome {
  ADMIT             // matching arrivals admitted automatically (FR-016)
  HOLD              // explicit hold/deny condition — wins over ADMIT (FR-018, C1)
}
```

---

## New models

### `LobbyRoom` — per-meeting admission state (spec "Room (Lobby) State")

One row per meeting (created lazily on first arrival or first host control action). Holds the lock
flag, the effective admission policy carried from the meeting (002/011), and host-presence.

```prisma
/// LobbyRoom — admission state of a meeting's room (FR-011..FR-015, FR-003).
model LobbyRoom {
  id              String   @id @default(uuid())
  organizationId  String   // tenant boundary (FR-032)
  meetingId       String   @unique // one room per meeting
  // Effective policy snapshot carried from Meeting.admissionPolicy (002/011, FR-003).
  admissionPolicy String   @default("WAITING_ROOM") // "WAITING_ROOM" | "OPEN"
  locked          Boolean  @default(false)          // FR-011/FR-012
  lockedAt        DateTime?
  lockedByAccountId String?                         // null when SYSTEM/never locked
  hostPresentAt   DateTime?                         // set when a host first joins (C6)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id])
  meeting      Meeting      @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  arrivals     LobbyArrival[]
  autoAdmitRules AutoAdmitRule[]
  preScreeningGrants PreScreeningGrant[]

  @@index([organizationId])
}
```

### `LobbyArrival` — a single admission request (spec "Waiting Arrival")

The unit of admission decision and audit. De-duplicated per identity per meeting **while live**
(R7). `resolvedIdentityKey` is the stable attribution key: `acct:{accountId}` for member arrivals,
`guest:{guestIdentityId}` for participant-link arrivals (feature-001 guest model) — so one person is
one live queue row across duplicate/concurrent opens (FR-004).

```prisma
/// LobbyArrival — one person's request to enter a meeting (FR-001, FR-004..FR-010, FR-023).
model LobbyArrival {
  id                 String            @id @default(uuid())
  organizationId     String            // tenant boundary (FR-032)
  lobbyRoomId        String
  meetingId          String            // denormalized for queue/audit queries
  occurrenceId       String?           // per-occurrence scope when the link was per-occurrence

  // Resolved identity (feature-001) — exactly one of the two id columns is set.
  resolvedIdentityKey String           // 'acct:<id>' | 'guest:<id>' — de-dup + re-admission key (R7/R13)
  accountId          String?           // member arrival
  guestIdentityId    String?           // participant-link arrival (001 GuestIdentity)

  claimedDisplayName String            // shown to host/assistant (FR-020)
  reasonForVisit     String?           // optional; never blocks (FR-026)
  inviteStatus       InviteStatus      @default(UNKNOWN) // R4/FR-018a

  state              LobbyArrivalState @default(WAITING)
  // Decision attribution (null while WAITING).
  decisionKind       LobbyAdmissionKind?
  decidedByAccountId String?           // human decider; null for AUTO_RULE
  decidedByActorType LobbyDecisionActorType?
  matchedRuleId      String?           // the AutoAdmitRule that authorized an AUTO_RULE admit (FR-029)
  decisionReason     String?           // e.g. 'locked' | 'capacity' | free text for deny

  readmission        Boolean           @default(false) // distinguishes reconnect from first entry (FR-023/SC-009)
  arrivedAt          DateTime          @default(now())  // FIFO ordering key (FR-019)
  lastSeenAt         DateTime          @default(now())  // refreshed by poll/heartbeat; drives idle sweep (R12)
  admittedAt         DateTime?
  droppedAt          DateTime?         // admitted participant lost connection (enables fast-path, C3)
  deniedAt           DateTime?
  leftAt             DateTime?
  createdAt          DateTime          @default(now())
  updatedAt          DateTime          @updatedAt

  organization Organization  @relation(fields: [organizationId], references: [id])
  lobbyRoom    LobbyRoom     @relation(fields: [lobbyRoomId], references: [id], onDelete: Cascade)
  guestIdentity GuestIdentity? @relation(fields: [guestIdentityId], references: [id])
  flags        LobbyArrivalFlag[]

  @@index([organizationId, meetingId, state])
  @@index([lobbyRoomId, arrivedAt])          // FIFO queue render (FR-019)
  @@index([state, lastSeenAt])               // idle sweeper claim (R12)
  @@index([guestIdentityId])
}
```

**Partial unique index (non-declarative — `prisma/migrations-extra/`).** Prisma cannot express a
partial unique index, so add to `packages/database/prisma/migrations-extra/append_only.sql` (or a new
`lobby_constraints.sql` applied by the same mechanism as `identity_constraints.sql`):

```sql
-- One LIVE queue entry per person per meeting (FR-004). Terminal rows (DENIED/LEFT)
-- are historical and excluded, so a deny-then-return creates a fresh row (R7/R13).
CREATE UNIQUE INDEX lobby_arrival_one_live_per_identity
  ON "LobbyArrival" ("meetingId", "resolvedIdentityKey")
  WHERE "state" IN ('WAITING', 'ADMITTED');
```

### `LobbyArrivalFlag` — assistant/host annotation on an arrival (FR-019b/US4-AS5)

```prisma
/// LobbyArrivalFlag — a pre-screening note/flag for the host's attention (US4-AS5).
model LobbyArrivalFlag {
  id             String   @id @default(uuid())
  organizationId String
  arrivalId      String
  note           String   // free text shown to the host alongside the arrival
  createdByAccountId String
  createdByActorType LobbyDecisionActorType
  createdAt      DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])
  arrival      LobbyArrival @relation(fields: [arrivalId], references: [id], onDelete: Cascade)

  @@index([organizationId, arrivalId])
}
```

### `AutoAdmitRule` — configurable admission rule (spec "Admission Policy / Auto-Admit Rule")

Org-scoped, optionally narrowed to one meeting. Matches on role and/or invite status; precedence is
fixed in code (R3/C1), not stored as priority.

```prisma
/// AutoAdmitRule — role/invite-status auto-admit or hold condition (FR-016..FR-018, C1).
model AutoAdmitRule {
  id             String           @id @default(uuid())
  organizationId String
  meetingId      String?          // null = org-wide default; set = meeting-specific
  lobbyRoomId    String?          // resolved binding when meeting-specific
  // Match conditions (at least one non-null; both null is rejected at the boundary).
  matchRole      OrgRole?         // e.g. ASSISTANT/HOST auto-admit (US3-AS1)
  matchInviteStatus InviteStatus? // e.g. auto-admit INVITED (US3-AS2)
  outcome        AutoAdmitOutcome // ADMIT or HOLD (HOLD wins over ADMIT, FR-018)
  enabled        Boolean          @default(true)
  createdByAccountId String
  createdAt      DateTime         @default(now())
  updatedAt      DateTime         @updatedAt

  organization Organization @relation(fields: [organizationId], references: [id])
  lobbyRoom    LobbyRoom?   @relation(fields: [lobbyRoomId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId, enabled])
}
```

### `PreScreeningGrant` — assistant authority on a meeting's queue (spec "Pre-Screening Grant")

```prisma
/// PreScreeningGrant — lets a specific assistant act on a specific meeting's queue (FR-019b, FR-025a).
model PreScreeningGrant {
  id                 String    @id @default(uuid())
  organizationId     String
  meetingId          String
  lobbyRoomId        String?
  assistantAccountId String    // the granted assistant (must be an ACTIVE member, role ASSISTANT/…)
  grantedByAccountId String    // host/owner/admin who granted it
  revokedAt          DateTime? // immediate authority end on revoke (FR-025a)
  createdAt          DateTime  @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])
  lobbyRoom    LobbyRoom?   @relation(fields: [lobbyRoomId], references: [id], onDelete: Cascade)

  @@unique([meetingId, assistantAccountId]) // one live grant per (meeting, assistant)
  @@index([organizationId, meetingId])
  @@index([organizationId, assistantAccountId])
}
```

---

## Edits to existing models (back-relations only — additive)

Append these relation fields (no scalar columns added to existing tables):

- `Organization` — add: `lobbyRooms LobbyRoom[]`, `lobbyArrivals LobbyArrival[]`,
  `lobbyArrivalFlags LobbyArrivalFlag[]`, `autoAdmitRules AutoAdmitRule[]`,
  `preScreeningGrants PreScreeningGrant[]`.
- `Meeting` — add: `lobbyRoom LobbyRoom?` (1:1).
- `MeetingOccurrence` — no FK required (occurrenceId on `LobbyArrival` is a plain scope column; a
  back-relation is optional and omitted to keep the occurrence model lean).
- `GuestIdentity` — add: `lobbyArrivals LobbyArrival[]` (back-relation for the `guestIdentityId` FK).

---

## Tenant scoping & exports (R15, Article VII)

- Add to `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS`: `LobbyRoom`, `LobbyArrival`,
  `LobbyArrivalFlag`, `AutoAdmitRule`, `PreScreeningGrant`. This makes every query through the
  request-scoped `TenantPrismaService` automatically org-scoped (FR-032, SC-011).
- Export the new model types + enums from `packages/database/src/index.ts` (mirroring the 002 block).
- **Participant/guest paths** (R6) use the raw client scoped explicitly by the token's `org` claim
  (`where: { organizationId }`), since guests have no `@OrgScoped` member request.

---

## State transitions (FR-028) — guarded, exactly-once (R7)

```
arriving ──> WAITING ──(host/assistant admit | auto-rule)──> ADMITTED ──(media handoff, 004)
                │ └────(host/assistant deny)──> DENIED
                │ └────(abandon | idle sweep)──> LEFT
ADMITTED ──(connection lost)──> ADMITTED+droppedAt ──(rejoin, unlocked, in-window)──> ADMITTED(readmission=true)
                                                     └─(rejoin, locked)──> REFUSE_LOCKED (no row change; new WAITING only if policy re-queues)
room: unlocked ──(host lock)──> locked ──(host unlock)──> unlocked
```

Every transition is a guarded `updateMany(where: { id, state: <expected> })` (the 002 sweeper idiom):
- host override of an assistant decision: `updateMany(where state in ('WAITING') ... )` plus an
  explicit override branch that supersedes a just-made assistant decision and records
  `lobby.host_override` (FR-025, SC-008);
- invalid transition (admit a `LEFT`/`DENIED` arrival, lock without host presence) → no row updated →
  throw `INVALID_LOBBY_STATE` (409) (Article XII, FR-028).

## Audit event catalog (R9) — emitted, not stored here

`LOBBY_ACTIONS` added to `packages/shared/src/audit.ts`; recorder allowlist extended. Each event
carries actor (account/guest/SYSTEM), target (`LobbyArrival` or `LobbyRoom`), before/after state
where applicable, and the correlation id (FR-029):

| Action | Actor | Target | Notes |
|---|---|---|---|
| `lobby.arrival_waiting` | GUEST/ACCOUNT | LobbyArrival | held (FR-001) |
| `lobby.admitted` | ACCOUNT (host/assistant) | LobbyArrival | manual (FR-007); `before:WAITING after:ADMITTED` |
| `lobby.auto_admitted` | SYSTEM | LobbyArrival | `matchedRuleId` recorded (FR-029/SC-010-AS4) |
| `lobby.denied` | ACCOUNT | LobbyArrival | FR-008 |
| `lobby.readmitted` | SYSTEM/ACCOUNT | LobbyArrival | `readmission:true` (FR-023) |
| `lobby.left` | GUEST/ACCOUNT/SYSTEM | LobbyArrival | abandon or idle sweep (FR-005) |
| `lobby.room_locked` / `lobby.room_unlocked` | ACCOUNT | LobbyRoom | FR-014 |
| `lobby.policy_updated` | ACCOUNT | AutoAdmitRule | rule create/update/delete (FR-016) |
| `lobby.prescreen_granted` / `lobby.prescreen_revoked` | ACCOUNT | PreScreeningGrant | FR-019b/FR-025a |
| `lobby.prescreen_action` | ACCOUNT (assistant) | LobbyArrival | assistant admit/deny/flag (FR-019b) |
| `lobby.host_override` | ACCOUNT (host) | LobbyArrival | supersedes assistant decision (FR-025) |
| `lobby.action_denied` | ACCOUNT/GUEST | LobbyArrival/LobbyRoom | default-deny observable (FR-031/SC-010-AS5) |
