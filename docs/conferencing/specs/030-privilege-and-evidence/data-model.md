# Phase 1 — Data Model: Tele-Law Privilege & Evidence (030)

All changes are **additive** to `packages/database/prisma/schema.prisma`. The feature is a
NEW sibling to 008's recording lifecycle: **no existing model is altered** except
`Organization` and `MediaSession`, which gain **additive back-relations only**. Conventions
match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column
+ `Organization` relation, `@@index([organizationId, …])`, `createdAt`/`updatedAt`,
`correlationId String` flowing to logs + the 009 audit event (Article XIII).

**Tenant scoping rule (Article VII / FR-008):** every owned model carries `organizationId`.
The public host/serve surfaces resolve the org from the **verified 002 session token's `org`
claim** and query through the **RAW `PrismaClient`** scoped by that org (the 004/008
public-path split — NEVER `TenantPrismaService`). A cross-org token presented against another
org's meeting/recording never matches → **404 NOT_FOUND** (indistinguishable from
nonexistent). Admin sealed-manifest reads resolve the org from an authenticated member access
token's ACTIVE membership.

**PII-freeness rule (Article XIV / FR-007):** the privilege `label` is an **i18n KEY**, the
`reason` a **short code** — never content, never a party name, never free text. Both custody
event ledgers record FACTS/ids/short codes only. The DTO mappers
(`apps/api/src/privilege/privilege.mappers.ts`) are the single projection point and re-state
this by construction.

**Append-only rule (Article XIV / FR-007):** the two **custody EVENT ledgers** are
DB-hardened append-only — `privilege_interval_event` + `sealed_session_access_event` refuse
ANY `UPDATE`/`DELETE` via the `audit_append_only()` triggers in
[`prisma/migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql).
The two **MUTABLE** rows (`recording_privilege_interval`, `sealed_session`) are deliberately
NOT triggered — each has a legitimate single state transition (see §6).

---

## 1. Enums (additive)

```prisma
/// The append-only privilege-interval custody event type (US4/FR-007).
enum PrivilegeIntervalEventType {
  MARKED_OPEN       // a host opened a privilege interval on a live session (FR-001)
  MARKED_CLOSED     // the host closed (mark-stop) an open interval (FR-002)
  RESOLVED_ON_END   // an OPEN interval was server-authoritatively closed on session-end (FR-006)
  REDACTION_APPLIED // the redaction port reported the excluded span removed (FR-004)
  REDACTION_FAILED  // the redaction port reported a failure (FR-004) — never a silent success
  MARK_DENIED       // a non-host mark attempt was refused server-side (default-deny, FR-001)
}

/// The sealed-session lifecycle status (US3). A sealed session's recording manifest/state
/// read is default-deny for non-host non-admin callers.
enum SealedSessionStatus {
  SEALED   // evidence/recording disclosure is gated (default)
  UNSEALED // access restored
}

/// The append-only sealed-session access event type (US3/US4/FR-007).
enum SealedSessionAccessEventType {
  SEALED         // the session was sealed (host)
  UNSEALED       // the session was unsealed (host)
  ACCESS_GRANTED // a host/admin read of the sealed session's manifest/state was allowed
  ACCESS_DENIED  // a non-permitted read was refused (default-deny, FR-005)
}
```

- `AuditActorType` (`ACCOUNT | GUEST | SYSTEM`) is the EXISTING 009 enum reused by both event
  ledgers — not introduced here.
- The `MARK_DENIED` value exists in the enum, but a denial has **no interval FK** so the
  authoritative denial record is the `privilege.mark_denied` AuditRecorder event (the 008
  denial convention); no `MARKED_DENIED` custody row is written for a refused mark.

---

## 2. `RecordingPrivilegeInterval` — a host-marked privilege span (US1/US2; FR-001…FR-004)

```prisma
model RecordingPrivilegeInterval {
  id             String  @id @default(uuid())
  organizationId String          // tenant boundary (FR-008)
  mediaSessionId String          // the 004 room this privilege span was marked on
  meetingId      String          // denormalized for the per-meeting timeline (013)
  recordingId    String?         // the ACTIVE Recording at open time (null if none was active)

  label  String?  // i18n KEY for the privilege label (FR-007) — NEVER PII / free text
  reason String?  // a short PII-free code (FR-007) — NEVER content / names

  startedAt DateTime  @default(now())  // mark-start (the interval open boundary)
  endedAt   DateTime?                  // mark-stop / resolve-on-end (set ONCE; null = OPEN, fail-closed)

  openedByAccountId String           // the host (counsel) who opened the interval (FR-001)

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String                // the open correlation id; flows to the audit event

  organization Organization             @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession             @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  events       PrivilegeIntervalEvent[]

  @@index([organizationId, mediaSessionId, startedAt]) // per-session interval scan (manifest derivation)
  @@index([organizationId, meetingId, startedAt])      // per-meeting timeline (013)
  @@index([mediaSessionId, endedAt])                   // the one-open-per-session CAS + resolve-on-end claim
  @@map("recording_privilege_interval")
}
```

- **Role.** A single attorney-client privilege span on a live `MediaSession`'s timeline.
  `startedAt` = mark-start; `endedAt` = mark-stop / resolve-on-end. `null` `endedAt` = the
  interval is **OPEN**.
- **MUTABLE — `endedAt` set ONCE (guarded CAS, FR-002).** Close is an
  `updateMany({ where: { id, endedAt: null }, data: { endedAt } })` that succeeds for exactly
  ONE caller (`closed.count === 1`); a loser gets `409 PRIVILEGE_NOT_OPEN`. **Not** trigger-
  blocked — a hard `no_update` trigger would wrongly refuse the legitimate close write.
- **One OPEN per session (FR-002).** Mark-start opens inside a transaction that first checks
  `findFirst({ mediaSessionId, endedAt: null })`; a second open while one is OPEN →
  `409 PRIVILEGE_ALREADY_OPEN`. The `(mediaSessionId, endedAt)` index backs the check.
- **`recordingId` is a best-effort pointer** (the ACTIVE recording at open time, or null). The
  manifest deriver (`PrivilegeManifestDeriverImpl`) matches privileged spans by
  `(organizationId, mediaSessionId)` — NOT by `recordingId` — and lets the pure deriver clamp
  to the recording's captured window, so a span opened while a different segment was active
  still excludes correctly.
- **Key invariant (US2/FR-003):** every interval overlapping a recording's captured span is
  SUBTRACTED from the served manifest; an interval still OPEN at read time (`endedAt = null`)
  excludes **fail-closed** to the recording's captured end.

---

## 3. `PrivilegeIntervalEvent` — append-only privilege custody (US4; FR-007)

```prisma
model PrivilegeIntervalEvent {
  id             String @id @default(uuid())
  organizationId String          // tenant boundary (FR-008)
  intervalId     String          // the privilege interval this event concerns
  mediaSessionId String          // denormalized for the session timeline (013)
  meetingId      String          // denormalized for the per-meeting timeline (013)

  eventType PrivilegeIntervalEventType // the trust-relevant action (FR-007)

  actorType      AuditActorType  // ACCOUNT | GUEST | SYSTEM (resolve sweeper)
  actorAccountId String?
  actorGuestId   String?

  reason String?  // a short PII-free denial/resolution/redaction code — NEVER content

  createdAt     DateTime @default(now())
  correlationId String                // flows to logs + the AuditRecorder event (same id)

  organization Organization               @relation(fields: [organizationId], references: [id])
  interval     RecordingPrivilegeInterval @relation(fields: [intervalId], references: [id], onDelete: Cascade)

  @@index([organizationId, mediaSessionId, createdAt]) // the session privilege timeline (013)
  @@index([organizationId, meetingId, createdAt])      // the per-meeting timeline (013)
  @@index([intervalId, eventType, createdAt])          // an interval's custody history (US4)
  @@map("privilege_interval_event") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The custody record for every privilege mark / close / resolve-on-end /
  redaction-applied / redaction-failed (the `MARK_DENIED` denial is recorded only via the
  AuditRecorder event — see §1).
- **APPEND-ONLY (DB-hardened).** `privilege_interval_event_no_update` /
  `_no_delete` triggers (BEFORE UPDATE / BEFORE DELETE → `audit_append_only()`) refuse any
  mutation with a `… append-only …` error. Proven by
  [`privilege-append-only.spec.ts`](../../apps/api/test/privilege-append-only.spec.ts).
- **Key invariant (FR-007):** custody is immutable + PII-free (ids, short codes, actor
  reference only — never the label free text, content, or names).

---

## 4. `SealedSession` — the sealed / in-camera construct (US3; FR-005)

```prisma
model SealedSession {
  id             String @id @default(uuid())
  organizationId String          // tenant boundary (FR-008)
  mediaSessionId String @unique  // 1:1 with the 004 MediaSession (the BreakoutSession precedent)
  meetingId      String          // denormalized for per-meeting timeline/queries (013)

  status SealedSessionStatus @default(SEALED)

  sealedByAccountId String           // the host who sealed the session (FR-005)
  sealedAt          DateTime  @default(now())
  unsealedAt        DateTime?        // set on unseal (status → UNSEALED)

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String                // the seal correlation id (Article XIII)

  organization Organization               @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession               @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  events       SealedSessionAccessEvent[]

  @@index([organizationId, meetingId]) // per-meeting lookup
  @@index([organizationId, status])    // sealed-session scans
  @@map("sealed_session")
}
```

- **Role.** A `1:1` seal over a `MediaSession` (`@unique mediaSessionId`) that gates
  EVIDENCE/recording disclosure. **Distinct from the 003 lobby room-lock** (admission): seal
  gates the recording manifest read, not who may join.
- **MUTABLE — `SEALED ↔ UNSEALED` lifecycle (no trigger).** Seal is an **idempotent upsert**
  keyed by `mediaSessionId` (a `P2002` race re-reads the existing row); unseal sets
  `status = UNSEALED`, `unsealedAt = now()`. Not trigger-blocked — the status flip is a
  legitimate update.
- **Key invariant (US3/FR-005):** while `status = SEALED`, only a host (host session token)
  or an org ADMIN/OWNER (member access token) may read the recording manifest/state;
  everyone else is **default-deny** (403 `SEALED_SESSION_ACCESS_DENIED`) + audited. Unsealing
  restores access.

---

## 5. `SealedSessionAccessEvent` — append-only seal custody (US3/US4; FR-007)

```prisma
model SealedSessionAccessEvent {
  id              String @id @default(uuid())
  organizationId  String          // tenant boundary (FR-008)
  sealedSessionId String          // the sealed session this event concerns
  meetingId       String          // denormalized for the per-meeting timeline (013)

  eventType SealedSessionAccessEventType // SEALED | UNSEALED | ACCESS_GRANTED | ACCESS_DENIED

  actorType      AuditActorType  // ACCOUNT | GUEST | SYSTEM
  actorAccountId String?
  actorGuestId   String?
  actorRole      String?         // resolved role at access (for the access-log view, US3)

  reason String?  // a short PII-free denial reason — NEVER content

  createdAt     DateTime @default(now())
  correlationId String                // flows to logs + the AuditRecorder event

  organization  Organization  @relation(fields: [organizationId], references: [id])
  sealedSession SealedSession @relation(fields: [sealedSessionId], references: [id], onDelete: Cascade)

  @@index([organizationId, sealedSessionId, createdAt]) // the per-session access log (US3)
  @@index([organizationId, meetingId, createdAt])       // per-meeting timeline (013)
  @@map("sealed_session_access_event") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role.** The custody record for every seal / unseal and every sealed-session
  manifest/state access (granted **and** denied). Carries the resolved `actorRole` so the
  access-log view shows who reached the sealed evidence.
- **APPEND-ONLY (DB-hardened).** `sealed_session_access_event_no_update` / `_no_delete`
  triggers (same `audit_append_only()` mechanism) refuse any mutation. Proven by
  [`privilege-append-only.spec.ts`](../../apps/api/test/privilege-append-only.spec.ts).
- **Key invariant (FR-005/FR-007):** every sealed-session access decision — including each
  refusal — is durably recorded BEFORE the 403 is observable (the `requireSealedAccess` gate
  awaits the ACCESS_DENIED custody row + the `privilege.seal_access_denied` audit event).

---

## 6. Append-only vs MUTABLE summary

| Model | `@@map` | Mutability | DB trigger? | Legitimate write |
| --- | --- | --- | --- | --- |
| `RecordingPrivilegeInterval` | `recording_privilege_interval` | MUTABLE | **No** | `endedAt` set ONCE (open→closed, guarded CAS) |
| `PrivilegeIntervalEvent` | `privilege_interval_event` | append-only | **Yes** (no_update/no_delete) | insert only |
| `SealedSession` | `sealed_session` | MUTABLE | **No** | `SEALED ↔ UNSEALED` status flip |
| `SealedSessionAccessEvent` | `sealed_session_access_event` | append-only | **Yes** (no_update/no_delete) | insert only |

---

## 7. Back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  privilegeIntervals        RecordingPrivilegeInterval[]
  privilegeIntervalEvents   PrivilegeIntervalEvent[]
  sealedSessions            SealedSession[]
  sealedSessionAccessEvents SealedSessionAccessEvent[]
}

model MediaSession {
  // … existing fields/relations unchanged …
  privilegeIntervals RecordingPrivilegeInterval[] // feature 030 — privilege spans marked on this room (additive)
  sealedSession      SealedSession?               // feature 030 — the 1:1 sealed/in-camera construct (additive back-relation)
}
```

No other existing model is altered. `Recording` is referenced by
`RecordingPrivilegeInterval.recordingId` (a nullable best-effort pointer) **without** a back-
relation (the deriver matches by `mediaSessionId`, not `recordingId`).

---

## 8. Migration & constraints

- One additive migration (`030_privilege_evidence`) creates the 3 enums + 4 models + the
  back-relations. The two append-only trigger pairs are appended to the migration's tail SQL
  (the create-only flow) and mirrored in
  [`prisma/migrations-extra/append_only.sql`](../../packages/database/prisma/migrations-extra/append_only.sql)
  (guarded by `to_regclass` so they are a no-op until the tables exist).
- The two triggers reuse the EXISTING `audit_append_only()` function (the 009 / consent /
  recording-event precedent) — no new trigger function is defined.
- `recording_privilege_interval` and `sealed_session` are deliberately **un-triggered** (see
  §6) — each has a single legitimate mutating transition the app guards in code.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 030_privilege_evidence`,
  regenerate the client (`postinstall`), then regenerate + commit the API contract
  (`pnpm --filter @repo/api-client generate`).
