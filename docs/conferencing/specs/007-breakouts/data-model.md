# Phase 1 — Data Model: Breakout Rooms & Session Segmentation

**Feature**: `007-breakouts` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Additive only.** No feature 001–006 model is altered. Breakout state attaches to
a 004 `MediaSession` (the parent room). All new models are tenant-scoped
(`organizationId`) and added to `TENANT_OWNED_MODELS`. The append-only `BreakoutEvent`
is append-only by service convention now (no update/delete code path), hardened by
feature 009's trigger work later — **exactly** as 005's `ScreenShareEvent` and 006's
`ChatModerationEvent`. `AuditActorType` (001) is reused for actor columns.

One additive migration: `pnpm --filter @repo/database migrate:dev -- --name breakouts`.
**Ordering constraint (Article XVI):** new models FK to `MediaSession` (004),
`ParticipantMediaState` (004), `GuestIdentity` (001), `Organization` (001), and use
the `AuditActorType` enum (001) — the migration timestamp prefix MUST sort **after**
`20260611150602_media_session` (and after the 006 `20260612000000_chat` migration on
this branch's history) so a clean `prisma migrate deploy` applies them in dependency
order. Target prefix: `20260612xxxxxx_breakouts` with `xxxxxx` later than `000000`.

---

## Entity overview

| Entity | Cardinality | Purpose |
|---|---|---|
| `BreakoutSession` | 1 per `MediaSession` (1:1) | Segmentation state of the parent room: open/closed, the optional server-authoritative timer, who opened it. The lifecycle anchor. |
| `BreakoutRoom` | N per `BreakoutSession` | One private media sub-room: name, status, parent-namespaced SFU room name. |
| `BreakoutMembership` | 1 current per (participant, `BreakoutSession`) | **Server-authoritative** placement of a participant in a room (or the main room when `roomId` null); the basis for the room-scoped credential and membership-scoped confidentiality. Includes a visibly-joined host/assistant observer. |
| `BreakoutEvent` | N (append-only) | Trust-relevant lifecycle/membership/observation record feeding the 013 timeline (the `AuditEvent` is the tamper-evident twin). Records membership/actions, never content. |

Enums: `BreakoutSessionStatus`, `BreakoutRoomStatus`, `BreakoutMemberRole`,
`BreakoutEventType`.

---

## Enums

```prisma
/// The parent room's segmentation lifecycle (FR-001/FR-003/FR-013). Server-
/// authoritative; OPEN → CLOSED on manual return-all, timer expiry, or parent end.
enum BreakoutSessionStatus {
  OPEN   // breakouts are live; participants may be in sub-rooms
  CLOSED // ended (return-all / timer / parent session ended); rooms are closed
}

/// A single breakout room's lifecycle (FR-002/FR-009). OPEN until the session
/// closes; CLOSED rooms confer no access and reject moves into them (FR-009).
enum BreakoutRoomStatus {
  OPEN
  CLOSED
}

/// The role scope of a breakout membership (FR-016). A normal placed participant,
/// or a host/assistant who explicitly (visibly) joined to observe.
enum BreakoutMemberRole {
  MEMBER   // an assigned/moved participant (the small group)
  OBSERVER // a host/assistant who explicitly joined the breakout — VISIBLE to members
}

/// The append-only breakout lifecycle / timeline-feeding event type (FR-023, US1).
/// Open enum: a V2 template/conditional-assignment event attaches additively WITHOUT
/// reshaping the model (FR-027). Mirrors ScreenShareEventType / ChatModerationEventType.
enum BreakoutEventType {
  OPENED          // the host opened breakouts (created the session + rooms)
  CLOSED          // breakouts ended (return-all / timer / parent end)
  ROOM_CREATED    // a breakout room was created + named
  ASSIGNED        // a participant was assigned to a breakout (first placement)
  MOVED           // a participant moved room → room (incl. back to main)
  RETURNED_ALL    // every member returned to the main room (manual or timer-driven)
  AUTO_ASSIGNED   // participants auto-distributed across rooms (with placements)
  TIMER_SET       // a time limit was set on the breakout session
  TIMER_EXTENDED  // the host extended the timer (delaying auto-return)
  TIMER_EXPIRED   // the server timer fired → auto-return (actor SYSTEM)
  OBSERVER_JOINED // a host/assistant explicitly (visibly) joined a breakout
  OBSERVER_LEFT   // a host/assistant left a breakout (move/return)
  ACTION_DENIED   // a non-permitted breakout-control attempt (default-deny)
}
```

---

## `BreakoutSession`

The segmentation state of a parent room. Created when the host first opens
breakouts (idempotent on `mediaSessionId @unique`). Holds the optional
**server-authoritative timer** (R4).

```prisma
model BreakoutSession {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-022)
  mediaSessionId String @unique // 1:1 with the 004 MediaSession (the parent room)
  meetingId      String // denormalized for per-meeting timeline/queries (013)

  status BreakoutSessionStatus @default(OPEN)

  openedByAccountId String   // the host who opened breakouts (FR-001)
  openedAt          DateTime @default(now())
  closedAt          DateTime? // set on return-all / timer / parent-end
  closedReason      String?   // 'host_return_all' | 'timer_expired' | 'parent_ended'

  // Server-authoritative timer (FR-012/FR-013, R4). All null = untimed (stays open
  // until manual return-all). timerEndsAt is the source of truth; the sweeper claims
  // by it. closingWarningAt = timerEndsAt - BREAKOUT_CLOSING_WARNING_SEC.
  timerEndsAt        DateTime? // absolute UTC expiry; null = no timer
  closingWarningAt   DateTime? // when to surface the closing warning; null = no timer
  warningEmittedAt   DateTime? // set once the warning fired (idempotent guard)
  timerSetByAccountId String?  // last host who set/extended the timer (LWW marker)
  timerSetAt          DateTime? // last timer change (LWW marker)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization        @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession        @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  rooms        BreakoutRoom[]
  memberships  BreakoutMembership[]
  events       BreakoutEvent[]

  @@index([organizationId, meetingId])
  // The timer sweeper's due-row claim (Article X): OPEN sessions past their timer.
  @@index([status, timerEndsAt])
  @@index([status, closingWarningAt]) // the closing-warning claim
}
```

**Validation / invariants.**
- One `BreakoutSession` per parent `MediaSession` (the `@unique`); re-open after a
  close creates a *new* session row (history preserved) — handled in the service by
  closing the prior and creating fresh (the prior's `status = CLOSED`).
- `timerEndsAt`/`closingWarningAt` set together or both null (app-validated).
- `status` flips `OPEN → CLOSED` once via a guarded `updateMany` (exactly-once
  return-all, R4).

---

## `BreakoutRoom`

One private media sub-room of the parent. The SFU room name is parent-namespaced
(R2) so it is globally unique and org-scoped.

```prisma
model BreakoutRoom {
  id                String @id @default(uuid())
  organizationId    String // tenant boundary (FR-022)
  breakoutSessionId String
  mediaSessionId    String // denormalized: the parent room (for credential room-name derivation)
  meetingId         String // denormalized for the per-meeting timeline (013)

  name     String // host-given name (FR-001); niche labels are i18n at the surface, not stored
  roomName String @unique // SFU sub-room name: "<parentRoomName>__brk_<id>" (R2) — never reused cross-org
  status   BreakoutRoomStatus @default(OPEN)

  createdByAccountId String // the host who created it (FR-001)
  sequence           Int    // 0-based creation order (stable ordering for the panel)
  closedAt           DateTime?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization    Organization        @relation(fields: [organizationId], references: [id])
  breakoutSession BreakoutSession     @relation(fields: [breakoutSessionId], references: [id], onDelete: Cascade)
  memberships     BreakoutMembership[]

  @@index([organizationId, breakoutSessionId, status])
  @@index([breakoutSessionId, sequence]) // panel render order
}
```

**Validation / invariants.**
- At least two rooms per open session (FR-001) — app-validated at open time; an
  empty room (no members) is valid (FR / edge case "more rooms than participants").
- A move into a `CLOSED` room is rejected `409 BREAKOUT_CLOSED` (FR-009).
- `roomName` is derived once and `@unique` (mirrors `MediaSession.roomName`).

---

## `BreakoutMembership`

The **server-authoritative** placement (R3). One **current** row per participant per
breakout session. `roomId = null` ⇒ the participant is in the **main room** (placed
back / not yet assigned); a non-null `roomId` ⇒ in that breakout. A visibly-joined
host/assistant is an `OBSERVER` row in the target room. Access to a breakout's
media/chat ends when the row's `roomId` changes away (membership-scoped, FR-008).

```prisma
model BreakoutMembership {
  id                String @id @default(uuid())
  organizationId    String // tenant boundary (FR-022)
  breakoutSessionId String
  roomId            String? // the breakout room; null = the MAIN room (server-authoritative truth)
  mediaSessionId    String // denormalized: the parent room (credential derivation, queries)
  meetingId         String // denormalized for queries (013)

  // The placed participant's resolved identity (001), mirroring ParticipantMediaState.
  resolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>' — the de-dup + reconcile key
  participantId       String? // ParticipantMediaState.id at placement (convenience; key is authoritative)
  accountId           String? // member participant
  guestIdentityId     String? // guest participant (001 GuestIdentity)
  displayName         String  // claimed name for the breakout roster (attribution survives leaving)

  role BreakoutMemberRole @default(MEMBER) // MEMBER | OBSERVER (a visible host/assistant join, FR-016)

  // Lifecycle of THIS placement (FR-008). currentAt null = superseded (moved away);
  // the CURRENT placement has currentAt set. Append a new row per move? No — we keep
  // one row per (participant, session) and UPDATE roomId/role, recording the move in
  // BreakoutEvent (the audit/timeline twin). leftAt set when the session closes / the
  // participant leaves entirely.
  assignedByAccountId String   // the host who placed/moved them (FR-005); 'system' on auto-return
  assignedAt          DateTime @default(now()) // last placement change (LWW marker)
  leftAt              DateTime? // they left the session entirely (membership ended)

  // Credential bookkeeping (the token itself is NEVER stored — 004/005 rule).
  credentialIssuedAt  DateTime? // when the latest target-room credential was minted
  credentialExpiresAt DateTime? // its expiry (short TTL; renewal re-mints)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization    Organization    @relation(fields: [organizationId], references: [id])
  breakoutSession BreakoutSession @relation(fields: [breakoutSessionId], references: [id], onDelete: Cascade)
  room            BreakoutRoom?   @relation(fields: [roomId], references: [id], onDelete: Cascade)
  guestIdentity   GuestIdentity?  @relation(fields: [guestIdentityId], references: [id])

  @@unique([breakoutSessionId, resolvedIdentityKey]) // one current placement per identity per session (idempotent move)
  @@index([organizationId, breakoutSessionId, roomId]) // a breakout's roster (membership-scoped reads)
  @@index([roomId, role]) // observer-presence + room-roster scans
  @@index([guestIdentityId])
}
```

**Validation / invariants.**
- One current placement per (participant, session) — the `@@unique`; a move is an
  **update** of `roomId`/`role`/`assignedAt` (guarded), and a `BreakoutEvent` MOVED
  row records source→target (the history/timeline). This keeps "current membership"
  a single fast lookup while the event log holds the chronology.
- `role = OBSERVER` rows are **included** in the breakout roster (no hidden flag) so
  members see the host/assistant is present (FR-016). The DTO never omits observers.
- Moving away (`roomId` change) or `leftAt` set ⇒ access to the prior room ends
  (FR-008) — enforced by the room-scoped credential (the participant holds no token
  for the old room) + server-side roster reads keyed on the current `roomId`.
- A move targeting a `CLOSED` room or `CLOSED` session is rejected (FR-009) before
  any update.

**Why update-in-place + an event log (not append-only membership rows).** The
*current* room is a hot read (every roster render, every reconnect, every move
guard); a single updatable row keyed `@@unique([session, identity])` makes it O(1)
and idempotent (the 004 `ParticipantMediaState` precedent — one live presence per
identity, updated in place). The **chronology** (who moved where, when, by whom)
lives in the append-only `BreakoutEvent` (the 013 timeline + the audit twin), so no
history is lost. This mirrors 005 exactly: `ScreenShareState` holds the current
single-active-share pointer (updated), `ScreenShareEvent` is the append-only log.

---

## `BreakoutEvent`

The append-only lifecycle/membership/observation record (R9). Written in the same
handler as the `AuditRecorder` event with the same `correlationId`; carries
everything 013 needs to place a breakout action on the session timeline. Records
membership and actions, **never** breakout content (FR-018).

```prisma
model BreakoutEvent {
  id                String @id @default(uuid())
  organizationId    String // tenant boundary (FR-022)
  breakoutSessionId String
  mediaSessionId    String // denormalized for the session timeline (013) without a join
  meetingId         String // denormalized for the per-meeting timeline (013)

  eventType BreakoutEventType // the trust-relevant action (FR-023)

  // Actor (FR-021) — the resolved identity that acted, or SYSTEM for a timer-driven
  // auto-return. Mirrors the AuditEvent actor columns.
  actorType      AuditActorType // ACCOUNT | GUEST | SYSTEM (reuse the 001 enum)
  actorAccountId String?
  actorGuestId   String?

  // Target participant (FR-021) — the placed/moved/observing participant for
  // ASSIGNED/MOVED/OBSERVER_*; null for room/session-level events.
  targetParticipantId       String? // ParticipantMediaState.id
  targetResolvedIdentityKey String? // 'acct:<id>' | 'guest:<id>'

  // The room(s) involved (FR-005). For MOVED: source→target. For ASSIGNED/OBSERVER_*:
  // targetRoomId. For ROOM_CREATED: targetRoomId. Null for session-level events.
  sourceRoomId String? // the room moved FROM (null = main room) — MOVED only
  targetRoomId String? // the room moved/assigned/observed INTO (null = main room)

  // Before/after + detail for timer/auto-assign/denial (FR-023) — PII-free, no content.
  previousValue Json? // e.g. { timerEndsAt } before extend, or { roomId } before move
  newValue      Json? // e.g. { timerEndsAt }, { placements: [...] }, { reason, attemptedAction }

  correlationId String // flows to logs + the AuditRecorder event (Article XIII)
  createdAt     DateTime @default(now())

  organization    Organization    @relation(fields: [organizationId], references: [id])
  breakoutSession BreakoutSession @relation(fields: [breakoutSessionId], references: [id], onDelete: Cascade)

  @@index([organizationId, mediaSessionId, createdAt]) // the session breakout timeline (013)
  @@index([organizationId, meetingId, createdAt]) // the per-meeting timeline (013)
  @@index([breakoutSessionId, eventType, createdAt]) // lifecycle/membership history view
}
```

**Append-only.** No service code path updates or deletes a `BreakoutEvent`
(write-once in the action's handler). Feature 009 hardens this with the same
append-only trigger it applies to `audit_log`/`consent_record`/`ScreenShareEvent`.
`newValue`/`previousValue` are PII-free and never carry a chat/media body.

---

## Relations added to existing models (back-relations only — additive)

```prisma
// Organization (001) — add back-relations (additive):
//   breakoutSessions    BreakoutSession[]
//   breakoutRooms       BreakoutRoom[]
//   breakoutMemberships BreakoutMembership[]
//   breakoutEvents      BreakoutEvent[]

// MediaSession (004) — add back-relation (additive, 1:1):
//   breakoutSession BreakoutSession?

// GuestIdentity (001) — add back-relation (additive):
//   breakoutMemberships BreakoutMembership[]
```

No column on any existing model changes. (Mirrors how 005/006 added only
back-relations to `MediaSession`/`Organization`/`GuestIdentity`.)

---

## Tenant scoping (`packages/database/src/tenant.ts`)

Add the four new models to `TENANT_OWNED_MODELS` so the tenant client auto-scopes
every query by `organizationId` (Article VII), exactly as 005/006 did:

```ts
// Feature 007 — breakout rooms & session segmentation (Article VII).
'BreakoutSession',
'BreakoutRoom',
'BreakoutMembership',
'BreakoutEvent',
```

The public breakout path (host/guest tokens, like 004/005/006) verifies the
`guest_session`/`meeting_host` token in-handler and scopes by the token's `org`
claim via the **raw** `PrismaClient` (guests have no `@OrgScoped` member request);
a staff read surface (admin) uses the request-scoped `TenantPrismaService`. Either
way, no breakout/membership/event of one org (or one meeting) is reachable by
another (FR-022/SC-014).

---

## State machines

**Breakout session lifecycle (FR-001/FR-003/FR-013).**

```
(none) --open--> OPEN --return-all (host)----> CLOSED
                  |  --timer expiry (SYSTEM)--> CLOSED
                  |  --parent session ended----> CLOSED
                  └--extend timer (host, LWW)--> OPEN (timerEndsAt rewritten)
```
- `OPEN → CLOSED` is a guarded `updateMany(where: { id, status: 'OPEN' })` →
  exactly-once (R4); the winner re-credentials all members to the main room and sets
  each room `CLOSED` (no member stranded, FR-006/SC-003).

**Participant placement (FR-005/FR-008).**

```
main(roomId=null) --assign--> breakout A(roomId=A)
breakout A --move--> breakout B (roomId A→B; old credential void, B credential minted)
breakout B --move/return--> main (roomId=null; back in the parent room)
any --session leaves entirely--> leftAt set (membership ended)
```
- Every transition: guarded update of the single membership row + a `BreakoutEvent`
  MOVED/ASSIGNED/RETURNED_ALL row + the target-room credential mint (R2/R3).

**Observer (host/assistant) presence (FR-016/FR-017).**

```
not-in-breakout --join breakout (explicit)--> OBSERVER row in room (VISIBLE in roster)
OBSERVER --leave (move/return)--> row roomId changes; access ends; OBSERVER_LEFT recorded
```

---

## How requirements map to the model

| Requirement | Model support |
|---|---|
| FR-001 create+name rooms (host) | `BreakoutSession` (open) + `BreakoutRoom` (name, sequence); `breakout.opened`/`room_created` events |
| FR-002 sub-room of parent; never outlives it | `BreakoutRoom.roomName` parent-namespaced; sweeper closes on parent end (R6) |
| FR-005 assign/move + re-credential | `BreakoutMembership.roomId` update + `MediaServerPort` target-room mint; MOVED event source→target |
| FR-006 return-all, no stranded | guarded `status OPEN→CLOSED`; all memberships → `roomId=null`; RETURNED_ALL event |
| FR-007 server-authoritative membership | `BreakoutMembership` is truth; credential is a consequence; reconcile on the row |
| FR-008 access ends with membership | room-scoped credential + roster keyed on current `roomId`; `leftAt` |
| FR-009 race / closed-room move | `BreakoutRoom.status`/`BreakoutSession.status` guard → `409 BREAKOUT_CLOSED` |
| FR-010 auto-assign (even/grouping) | batch `BreakoutMembership` writes; `breakout.auto_assigned` + per-placement events |
| FR-012/FR-013 timer + idempotent auto-return | `timerEndsAt`/`closingWarningAt`/`warningEmittedAt`; sweeper + guarded close (R4) |
| FR-014 breakout chat (006 seam) | `BreakoutChatScopePort` (no schema here — 006 owns the store, R8) |
| FR-015..FR-017 confidentiality + visible observation | membership + room-scoped credential; `BreakoutMemberRole.OBSERVER` in roster; OBSERVER_* events |
| FR-018 records not content | `BreakoutEvent` carries ids/types/before-after only; no body columns |
| FR-019/FR-020 policy inheritance | **no** policy columns on any breakout model; read-through seams (R10) |
| FR-021/FR-022/FR-023 attribution/tenant/audit | actor columns; `organizationId` + `TENANT_OWNED_MODELS`; `BREAKOUT_ACTIONS` via `AuditPort` |
| FR-027 V2 extensibility | open `BreakoutEventType` enum; membership model identical for conditional/template modes |
