# Phase 1 — Data Model: In-Meeting Moderation Controls (027)

All changes are **additive** to `packages/database/prisma/schema.prisma` (one versioned migration, `20260620110100_027_moderation`). The feature OWNS four new models (`AbuseReport`, `AbuseReportEvent`, `HandRaiseRequest`, `HandRaiseEvent`) + three new enums (`AbuseReportCategory`, `AbuseReportState`, `HandRaiseState`), and EXTENDS two existing 003/004 models additively (`ParticipantMediaState` gains four nullable moderation-marker columns; `LobbyArrivalState` gains the `EJECTED` value). No existing column is altered or removed; `Organization` gains additive back-relations only. Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `correlationId` (Article XIII), `createdAt`, `@@index([organizationId, …])`.

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. The `@Public` participant/host paths read/write through the RAW `PrismaClient` (`@Inject(PRISMA)`) scoped by the session token's `org` claim — NOT the request-scoped `TenantPrismaService`, because a guest/host session token carries no `@OrgScoped` member request (the 004/005 split). The `@OrgScoped` staff abuse-review path reads/writes through `TenantPrismaService` (the attendance precedent), so a foreign `:orgId`/`:reportId` is `NOT_FOUND` by construction.

**Append-only rule (Article XIV/IX).** Three of the four owned tables are append-only — `UPDATE`/`DELETE` are refused at the DB level by the 009 `audit_append_only()` trigger (bound in `prisma/migrations-extra/append_only.sql`, guarded by `to_regclass`): `abuse_report` (the immutable abuse evidence), `abuse_report_event` (the review-state history), and `hand_raise_event` (the hand-raise lifecycle history). `hand_raise_request` is INTENTIONALLY MUTABLE (its `RAISED → ACKNOWLEDGED|LOWERED|DISMISSED` lifecycle is a per-row CAS `updateMany`) and gets NO trigger. Each owned table `@@map`s to a lowercase physical identifier so the trigger's unquoted name binds.

**PII rule (Article XIV / FR-006).** The abuse-report free-text `note` is the ONLY PII field across the whole feature. It is stored as evidence on `AbuseReport`, shown to a reviewer in the staff list, and NEVER copied into an audit payload or a realtime delta. The `FORBIDDEN_KEY` scrub does NOT catch a `note` key, so the typed audit builders omit it **structurally** (no builder accepts a `note` parameter — proven by `moderation-audit-catalog.spec.ts` INV-NO-NOTE-IN-BUILDERS).

---

## 1. Enums

### 1.1 New enums (owned)

```prisma
/// AbuseReport category (FR-005, required at file time). Mirrors the wire enum
/// ABUSE_CATEGORIES in dto/moderation.dto.ts.
enum AbuseReportCategory {
  HARASSMENT
  HATE_SPEECH
  SEXUAL_CONTENT
  SELF_HARM
  SPAM
  OTHER
}

/// The staff review lifecycle of one report (FR-005). The report ROW stays
/// immutable evidence; the state lives here AND each transition is an append-only
/// AbuseReportEvent (the audit row never carries the free-text note).
enum AbuseReportState {
  OPEN       // filed; awaiting staff triage
  REVIEWING  // staff is reviewing
  RESOLVED   // staff confirmed + resolved
  DISMISSED  // staff dismissed (not actionable)
}

/// The hand-raise lifecycle (FR-004). RAISED → ACKNOWLEDGED | LOWERED | DISMISSED.
/// One LIVE (RAISED) raise per identity is enforced by a partial unique index
/// (raise while RAISED → 409); a per-row CAS guards each transition.
enum HandRaiseState {
  RAISED       // the participant has a live hand-raise (request-to-speak)
  ACKNOWLEDGED // the host/assistant acknowledged it (still in the queue history)
  LOWERED      // the raiser lowered their own hand
  DISMISSED    // the host/assistant dismissed it
}
```

### 1.2 Extended enum (additive value on the 003 `LobbyArrivalState`)

```prisma
enum LobbyArrivalState {
  WAITING
  ADMITTED
  DENIED
  LEFT
  EJECTED // feature 027 — host/assistant removed this arrival from the meeting (FR-003).
          // NON-LIVE: never auto-readmitted; a fresh arrival is a new WAITING row a host
          // may re-admit, but a LOCKED room refuses (ROOM_LOCKED).
}
```

- **Role.** `EJECTED` is the marker that makes an eject *stick*: the lobby readmission fast-path (`lobby.service.ts`, `findLiveArrival`) closes for an `EJECTED` last-arrival (`if (last.state === 'EJECTED') return null;`), so an ejected identity is never auto-readmitted. The conjunction with a locked room → `ROOM_LOCKED` (FR-003, SC-002). It is *not* a permanent ban: a fresh arrival to an UNLOCKED waiting room HOLDs as a new `WAITING` row the host may admit.

---

## 2. `AbuseReport` — immutable abuse evidence (FR-005/FR-006; US3)

```prisma
model AbuseReport {
  id             String @id @default(uuid())
  organizationId String              // tenant boundary (FR-005)
  meetingId      String              // denormalized for the staff list query
  mediaSessionId String              // denormalized — the live room the report was filed in

  // The reporter (the filing participant) — resolved identity (feature 001).
  reporterResolvedIdentityKey String // 'acct:<id>' | 'guest:<id>'
  reporterAccountId           String?
  reporterGuestIdentityId     String?
  reporterParticipantId       String? // the reporter's ParticipantMediaState row (if known)

  // The reported subject — OPTIONAL (a general meeting report carries none, FR-005).
  reportedParticipantId       String?
  reportedResolvedIdentityKey String?

  category AbuseReportCategory       // the chosen category (required, FR-005)

  /// The ONLY free-text PII field (optional, MaxLength 2000 at the DTO). Retained as
  /// evidence; NEVER copied into an audit payload or a realtime delta (FR-006).
  note String?

  // Denormalized current review state (kept in sync via AbuseReportEvent appends).
  reportState AbuseReportState @default(OPEN)

  correlationId String            // Article XIII; flows from x-correlation-id
  createdAt     DateTime @default(now())

  organization Organization       @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  events       AbuseReportEvent[]

  @@index([organizationId, meetingId, reportState, createdAt(sort: Desc)]) // staff list (newest-first)
  @@index([organizationId, reportState])
  @@map("abuse_report") // MUST match the 009 trigger's unquoted identifier
}
```

- **Append-only (DB trigger):** `abuse_report_no_update` / `abuse_report_no_delete` refuse any `UPDATE`/`DELETE` (proven by `us3-abuse-report.spec.ts` INV-APPEND-ONLY — both `prisma.abuseReport.update`/`.delete` reject with `/append-only/i`). The `reportState` column is therefore a *filed snapshot*; the authoritative current state is the **latest `AbuseReportEvent.newState`** (`AbuseReportService.currentState`), never a rewrite of this row.
- **Invariant — note never audited (FR-006):** `note` is written to the row but the `moderation.abuse_reported` audit event carries only `{ category }` in `newValue`; the staff realtime delta carries `{ reportId, category, createdAt }`. No code path puts `note` anywhere but this column and the staff list DTO.
- **Tenant-scoping field:** `organizationId`. The `@Public` `file()` path sets it from the principal's org claim; the staff list/review reads it through `TenantPrismaService` (cross-tenant → `NOT_FOUND`, proven by INV-TENANT-ISOLATION).

---

## 3. `AbuseReportEvent` — append-only review-state history (FR-005; US3)

```prisma
model AbuseReportEvent {
  id             String @id @default(uuid())
  organizationId String  // tenant boundary
  abuseReportId  String

  // The acting reviewer (staff — account actor). null = the filing event (the reporter).
  actorAccountId String?

  previousState AbuseReportState? // null on the FILED event
  newState      AbuseReportState  // the resulting state

  correlationId String
  createdAt     DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  report       AbuseReport  @relation(fields: [abuseReportId], references: [id], onDelete: Cascade)

  @@index([organizationId, abuseReportId, createdAt])
  @@map("abuse_report_event") // MUST match the 009 trigger's unquoted identifier
}
```

- **Role.** The authoritative review trail. The first row is the FILED event (`previousState=null, newState=OPEN`, written in the same transaction as the `AbuseReport`). Each staff transition appends one row (`OPEN→REVIEWING→RESOLVED|DISMISSED`). `AbuseReportService.currentState` reads the latest by `createdAt desc`.
- **Append-only (DB trigger):** `abuse_report_event_no_update` / `_no_delete`. INSERT is permitted (the review path appends); UPDATE/DELETE are refused. A review transition therefore *appends* a new event rather than rewriting the report row — the immutable-evidence design (proven by INV-STAFF-REVIEW: the event sequence is `['OPEN','REVIEWING','RESOLVED']`).
- **PII-free:** ids + before/after state only — never the note.

---

## 4. `HandRaiseRequest` — mutable request-to-speak lifecycle (FR-004; US2)

```prisma
model HandRaiseRequest {
  id             String @id @default(uuid())
  organizationId String  // tenant boundary (FR-004)
  meetingId      String  // denormalized for the host queue query
  mediaSessionId String

  // The raiser — resolved identity (feature 001).
  raiserResolvedIdentityKey String // 'acct:<id>' | 'guest:<id>'
  raiserAccountId           String?
  raiserGuestIdentityId     String?
  raiserParticipantId       String? // the raiser's ParticipantMediaState row (if known)

  state HandRaiseState @default(RAISED)

  // Decision attribution (set on ACKNOWLEDGED/DISMISSED by host/assistant).
  decidedByAccountId String?
  decidedAt          DateTime?

  raisedAt      DateTime  @default(now()) // FIFO ordering key (FR-004)
  loweredAt     DateTime? // set on LOWERED/ACKNOWLEDGED/DISMISSED (terminal)
  correlationId String
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt

  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  events       HandRaiseEvent[]

  @@index([organizationId, meetingId, state, raisedAt]) // host FIFO queue render
  @@index([mediaSessionId, state, raisedAt])
  @@map("hand_raise_request")
}
```

- **Role.** The live request-to-speak lifecycle (a near-clone of feature 005's `ScreenShareRequest`). Created `RAISED`; transitioned to a terminal state via a per-row CAS (`updateMany WHERE id AND state='RAISED'`, count must be 1 else `409 HAND_NOT_RAISED`). The host FIFO queue is `findMany WHERE state='RAISED' ORDER BY raisedAt asc` (proven by INV-FIFO).
- **MUTABLE — no trigger:** intentionally has no append-only trigger (its lifecycle is a legitimate `UPDATE`); history is captured in the append-only `HandRaiseEvent`.
- **One-live-raise invariant (FR-004):** a PARTIAL UNIQUE INDEX `hand_raise_request_one_live_raise` on `(mediaSessionId, raiserResolvedIdentityKey) WHERE state = 'RAISED'` (hand-added in the migration — Prisma cannot express a partial unique). A concurrent/duplicate live raise → Postgres `23505` → `P2002` → `409 HAND_ALREADY_RAISED` (proven by INV-ONE-LIVE-RAISE). Terminal rows are unconstrained, so the same identity may raise → lower → raise repeatedly without colliding on a prior terminal row.
- **Tenant-scoping field:** `organizationId` (set from the session token's org claim; all queries filter on it).

---

## 5. `HandRaiseEvent` — append-only hand-raise lifecycle trail (FR-004/FR-006; US2)

```prisma
model HandRaiseEvent {
  id                 String @id @default(uuid())
  organizationId     String  // tenant boundary
  handRaiseRequestId String

  // The acting actor — an account (host/assistant/self-member) or null for a guest self-action.
  actorAccountId String?

  previousState HandRaiseState? // null on the RAISED event
  newState      HandRaiseState

  correlationId String
  createdAt     DateTime @default(now())

  organization Organization     @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  request      HandRaiseRequest @relation(fields: [handRaiseRequestId], references: [id], onDelete: Cascade)

  @@index([organizationId, handRaiseRequestId, createdAt])
  @@map("hand_raise_event") // MUST match the 009 trigger's unquoted identifier
}
```

- **Role.** The append-only history of one hand-raise. The first row is the `RAISED` event (`previousState=null`); each transition appends one row in the SAME transaction as the CAS. PII-free (ids + before/after state only).
- **Append-only (DB trigger):** `hand_raise_event_no_update` / `_no_delete`.

---

## 6. `ParticipantMediaState` — extended with moderation markers (FR-002/FR-003; US1)

The feature EXTENDS the existing 004 `ParticipantMediaState` with **four nullable columns** (no existing column is altered):

```prisma
model ParticipantMediaState {
  // … existing 004 columns unchanged …

  // Feature 027 — host-moderation markers (additive, nullable).
  forceMutedAt          DateTime? // set on host force-mute; null = self-controlled (FR-002)
  forceMutedByAccountId String?   // the moderator (host/assistant) who force-muted
  ejectedAt             DateTime? // set on host eject; the row is DISCONNECTED (FR-003)
  ejectedByAccountId    String?   // the moderator (host/assistant) who ejected

  // … existing relations / @@unique / @@index unchanged …
  // @@unique([mediaSessionId, resolvedIdentityKey])  ← the one-presence-per-identity key (reused by 027)
}
```

- **`forceMutedAt` is SEPARATE from `micMuted` (FR-002 — the sticky-mute invariant).** A force-mute sets BOTH `micMuted=true` AND `forceMutedAt=now`. The 004 self-update path (`MediaService.updateSelf`) refuses `micMuted:false` while `forceMutedAt !== null` (`409 FORCE_MUTED`) — so a self-unmute can NEVER clear a host mute. An `unmute` clears `forceMutedAt` (the mic stays muted as a courtesy; the participant regains self-control). Proven by `us1-force-mute-eject.spec.ts` INV-FORCE-MUTE-STICKY.
- **`ejectedAt` marks a host eviction (FR-003).** The eject transaction sets `connectionState='DISCONNECTED'`, `ejectedAt`, `ejectedByAccountId`, `leftAt`, `droppedAt`, AND flips the owning `LobbyArrival` (by `lobbyArrivalId`, guarded `state='ADMITTED'`) to `EJECTED`. Proven by INV-EJECT-NONLIVE.
- **Attribution columns** carry the moderator's account id only — never PII beyond the account id.
- **Tenant-scoping field:** `organizationId` (the moderation target is additionally constrained to the caller's `mediaSessionId` — a foreign participant id is `NOT_FOUND`).
- **No new trigger:** `ParticipantMediaState` remains mutable (it is the live media state, owned by 004).

---

## 7. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  abuseReports      AbuseReport[]
  abuseReportEvents AbuseReportEvent[]
  handRaiseRequests HandRaiseRequest[]
  handRaiseEvents   HandRaiseEvent[]
}
```

No other existing model is touched (the moderation rows reference `meetingId`/`mediaSessionId` by id without a back-relation on `Meeting`/`MediaSession` to avoid altering those models).

---

## 8. Migration & constraints

- One additive migration: `packages/database/prisma/migrations/20260620110100_027_moderation/migration.sql` — creates the three enums, the four tables, the `EJECTED` enum value, and the four `ParticipantMediaState` columns.
- **Non-declarative constraint** (Prisma cannot express it), hand-added in the migration's tail:
  - the PARTIAL UNIQUE INDEX `hand_raise_request_one_live_raise ON "hand_raise_request" ("mediaSessionId", "raiserResolvedIdentityKey") WHERE state = 'RAISED'` (one live raise per identity per session, FR-004).
- **Append-only triggers** reusing the 009 `audit_append_only()` function, bound in `prisma/migrations-extra/append_only.sql` under the "Feature 027" block (guarded by `to_regclass`): `abuse_report`, `abuse_report_event`, `hand_raise_event` (UPDATE + DELETE refused). `hand_raise_request` is deliberately NOT triggered.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 027_moderation`, regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
