# Phase 1 Data Model: Screen Sharing & Visual Collaboration

Feature `005-screen-share`. **Additive only** — no existing model is rewritten.
New models live in a clearly-headed block appended to
`packages/database/prisma/schema.prisma`, mirroring the per-feature comment-header
convention used for 001/002/003/004. `MediaSession` and `ParticipantMediaState`
(feature 004) are **unchanged**; the share context attaches to `MediaSession` 1:1.

Conventions matched from the existing schema: UUID `@id @default(uuid())`,
denormalized `organizationId` as the tenant boundary, `createdAt/updatedAt`,
composite `@@index` with `organizationId` first, enums named in `PascalCase` with
`SCREAMING_SNAKE_CASE` members, nullable FK columns with explicit relations.

Migration: `pnpm --filter @repo/database migrate:dev -- --name screen_share`.
Client regen is automatic (`postinstall`); `@repo/database/src/index.ts`
re-exports the new models/enums and `packages/database/src/tenant.ts` adds them to
`TENANT_OWNED_MODELS` (see "Exports & tenant scoping"). **No non-declarative SQL
is required for 005** — the append-only enforcement on the audit store is feature
009's; `ScreenShareEvent` is append-only by service convention now (no update/
delete code path) and is hardened by 009's trigger work when it lands.

---

## New enums

```prisma
/// Who may share in a room right now (FR-005/FR-009, C2). The room's initial mode
/// is the per-vertical default from the template seam (011); HOST_ONLY is the safe
/// default when none is supplied. A host's explicit change overrides it (recorded).
enum ScreenSharePermissionMode {
  HOST_ONLY        // default-deny baseline: only the host/practitioner may share
  EXPLICIT_GRANT   // host-only PLUS named per-participant grants (ScreenShareGrant rows)
  ALL_PARTICIPANTS // any connected participant may share (deliberate, recorded opt-out)
}

/// The source a presenter chose at share start (FR-001, US7). Reported by the
/// client from getDisplayMedia's displaySurface; recorded for the share history.
enum ScreenShareContentType {
  SCREEN // entire screen
  WINDOW // a single application window
  TAB    // a single browser tab
}

/// The append-only share lifecycle / audit-feeding event type (FR-029, US7). Open
/// enum: annotation event types (V2) attach additively WITHOUT reshaping the model
/// (FR-034). Spotlight/permission/policy changes are room-level; start/stop/takeover
/// are share-level; request_* are request-flow; *_denied are default-deny denials.
enum ScreenShareEventType {
  STARTED             // a share began (carries contentType + presenter)
  STOPPED             // a share ended (by presenter / host / disconnect — reason in payload)
  TAKEN_OVER          // a start replaced a prior active share (one-active-share, FR-014)
  REQUESTED           // a non-authorized participant requested to share (FR-010)
  REQUEST_GRANTED     // host granted a request (FR-011)
  REQUEST_DENIED      // host denied a request (FR-011)
  REQUEST_CANCELLED   // requester withdrew a pending request (FR-012)
  PERMISSION_GRANTED  // host granted a participant standing share permission (FR-007)
  PERMISSION_REVOKED  // host revoked a participant's share permission (FR-007)
  POLICY_CHANGED      // host changed the general permission mode (FR-007)
  SPOTLIGHT_CHANGED   // host set/cleared the presenter spotlight (FR-017/FR-019)
  START_DENIED        // an unauthorized share-start was blocked (default-deny, FR-005)
  SPOTLIGHT_DENIED    // a non-host spotlight attempt was blocked (default-deny, FR-019)
  PERMISSION_DENIED   // a non-host permission/request-decision attempt was blocked (default-deny, FR-007/FR-011)
}
```

> Adding a vertical does **not** add enum values (the share model is identical
> across verticals — relabel = i18n). Raising the concurrency limit to N>1 does
> **not** add enum values (multiple active shares = multiple `STARTED` rows with
> `endedAt IS NULL`).

---

## Model: `ScreenShareState`

The per-room share context — exactly **one row per `MediaSession`** (1:1, created
lazily on first share-relevant action, the lazy pattern 003/004 use). It holds the
authoritative share-permission mode, the spotlight target, the concurrency policy,
and a pointer to the current active share. Tenant-scoped.

```prisma
/// ScreenShareState — the per-room screen-sharing context (Key Entity "Share
/// Session"; FR-005/FR-009/FR-014/FR-017/FR-024). One per MediaSession (004);
/// tenant-scoped. Authoritative for who-may-share, the spotlight, and the single
/// active share. Created lazily on the first share action.
model ScreenShareState {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-028)
  mediaSessionId String @unique // 1:1 with the 004 MediaSession (the room)

  // Permission policy (FR-005/FR-009, C2). permissionMode is seeded from the
  // template seam (011) with the safe HOST_ONLY default; a host change overrides.
  permissionMode ScreenSharePermissionMode @default(HOST_ONLY)

  // Concurrency policy (FR-016, C1). 1 at MVP; configurable so N>1 later needs no
  // reshape. Seeded from env SCREEN_SHARE_MAX_CONCURRENT.
  maxConcurrentShares Int @default(1)

  // Spotlight (FR-017, room-level, host-authoritative; mirrors MediaSession.mode).
  spotlightParticipantId String?   // ParticipantMediaState.id currently spotlighted; null = none
  spotlightSetByAccountId String?  // last host who changed the spotlight (LWW marker)
  spotlightChangedAt      DateTime? // last spotlight change time (LWW marker, FR-019)
  autoSpotlightOnShare    Boolean   @default(false) // raise presenter to spotlight on start (FR-018)

  // The single active share pointer (FR-014/FR-024). The guarded-CAS target for
  // the one-active-share invariant. Null = no active share. (N>1 later: this
  // becomes advisory; activeness is read from ScreenShareEvent.endedAt IS NULL.)
  activeShareEventId String? @unique // → the current STARTED ScreenShareEvent

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization     @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession     @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  grants       ScreenShareGrant[]
  events       ScreenShareEvent[]

  @@index([organizationId, mediaSessionId])
}
```

> `activeShareEventId` is the **single-slot CAS target** for the one-active-share
> invariant (research C1): `updateMany where { id, activeShareEventId: <prior or
> null> }` — a losing concurrent writer re-reads and converges (the 004
> `MediaModeService` LWW pattern). It is `@unique` so a stale double-set is
> impossible.

---

## Model: `ScreenShareGrant`

A standing per-participant share permission granted by the host (used with
`EXPLICIT_GRANT`, and the durable record of a granted request). Tenant-scoped;
revocable. A grant **authorizes** a start (subject to the one-active-share rule);
it does **not** itself start a share.

```prisma
/// ScreenShareGrant — a host-granted standing permission for one participant to
/// share (Key Entity "Share Permission State"; FR-007/FR-011). Tenant-scoped;
/// revocable (revokedAt). Default-deny basis: absence of a grant (outside HOST_ONLY
/// host / ALL_PARTICIPANTS) means no share.
model ScreenShareGrant {
  id                 String @id @default(uuid())
  organizationId     String // tenant boundary (FR-028)
  screenShareStateId String

  // The granted participant's resolved identity (001), mirroring ParticipantMediaState.
  resolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>' — the participant who may share
  participantId       String? // ParticipantMediaState.id at grant time (convenience; identity key is authoritative)

  grantedByAccountId String   // the host who granted (FR-007/FR-011)
  grantedAt          DateTime @default(now())
  revokedAt          DateTime? // set on revoke; null = active grant (FR-007)
  revokedByAccountId String?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization     Organization     @relation(fields: [organizationId], references: [id])
  screenShareState ScreenShareState @relation(fields: [screenShareStateId], references: [id], onDelete: Cascade)

  @@unique([screenShareStateId, resolvedIdentityKey]) // one standing grant per identity per room (upsert on re-grant)
  @@index([organizationId, screenShareStateId, revokedAt]) // active-grant lookup at share-start
}
```

> The authorization check at share-start is: caller is host (always) **OR**
> `permissionMode = ALL_PARTICIPANTS` **OR** (`permissionMode` in
> {`EXPLICIT_GRANT`,`HOST_ONLY`} *and* an active `ScreenShareGrant` exists for the
> caller's `resolvedIdentityKey`). A revoke sets `revokedAt` (the grant row is
> kept for the history) and, per FR-007, stops a clearly-revoked in-progress share.

---

## Model: `ScreenShareEvent`

The **append-only** share lifecycle history — one row per trust-relevant share
action, also the request-flow state carrier and the active-share unit. It feeds
the 013 session timeline and is written alongside the `AuditRecorder` event
(research C6: two records, one handler/correlation id). **No update/delete code
path** (append-only by convention now; hardened by 009).

```prisma
/// ScreenShareEvent — the append-only share lifecycle / timeline-feeding record
/// (Key Entities "Active Share", "Share Request", "Share Audit/Record Event";
/// FR-001/FR-010..FR-015/FR-026/FR-029, US7). Tenant-scoped. Carries everything
/// 013 needs to place a share action on the session timeline. Written in the same
/// handler as the AuditRecorder event (same correlationId). Append-only.
model ScreenShareEvent {
  id                 String @id @default(uuid())
  organizationId     String // tenant boundary (FR-028)
  screenShareStateId String
  mediaSessionId     String // denormalized for timeline queries (013) without a join
  meetingId          String // denormalized for the per-meeting timeline (013)

  eventType ScreenShareEventType // the trust-relevant action (FR-029)

  // Actor (FR-027) — the resolved identity that acted (member, guest, or system on
  // a sweeper-driven stop). Mirrors the AuditEvent actor columns.
  actorType       AuditActorType // ACCOUNT | GUEST | SYSTEM (reuse the 001 enum)
  actorAccountId  String?
  actorGuestId    String?

  // Target participant (FR-027) — the presenter for STARTED/STOPPED/TAKEN_OVER,
  // the requester for REQUEST_*, the granted/revoked participant for PERMISSION_*,
  // the spotlighted participant for SPOTLIGHT_CHANGED. Null for room-level POLICY_CHANGED.
  targetParticipantId       String? // ParticipantMediaState.id
  targetResolvedIdentityKey String? // 'acct:<id>' | 'guest:<id>'

  // Share-specific (FR-001/US7). contentType set on STARTED/TAKEN_OVER only.
  contentType ScreenShareContentType?

  // Lifecycle for an ACTIVE share row (STARTED/TAKEN_OVER): endedAt null = active;
  // set on STOPPED/takeover. The one-active-share invariant reads endedAt IS NULL.
  startedAt DateTime  @default(now())
  endedAt   DateTime? // set when this active share ends (stop / taken over / disconnect)
  endReason String?   // 'presenter_stopped' | 'host_stopped' | 'taken_over' | 'presenter_disconnected' | 'source_unavailable' | 'permission_revoked'

  // Request-flow state (REQUESTED rows): pending → granted | denied | cancelled.
  // Carried so the host's pending-request view + FR-012 cancel are queryable.
  requestState String? // 'PENDING' | 'GRANTED' | 'DENIED' | 'CANCELLED' (null for non-request events)
  decidedByAccountId String? // the host who granted/denied (FR-011)
  decidedAt          DateTime?

  // Before/after for POLICY_CHANGED / SPOTLIGHT_CHANGED (FR-029) — PII-free.
  previousValue Json? // e.g. { permissionMode } or { spotlightParticipantId }
  newValue      Json? // e.g. { permissionMode } or { spotlightParticipantId } or { reason }

  // Extensibility link (FR-034): a V2 annotation overlay event attaches to a
  // specific active share by id without reshaping the model.
  activeShareEventId String? // self-relation → the STARTED row this event concerns (overlay/stop linkage)

  correlationId String   // flows to logs + the AuditRecorder event (Article XIII)
  createdAt     DateTime @default(now())

  organization     Organization     @relation(fields: [organizationId], references: [id])
  screenShareState ScreenShareState @relation(fields: [screenShareStateId], references: [id], onDelete: Cascade)
  activeShare      ScreenShareEvent?  @relation("ShareEventLineage", fields: [activeShareEventId], references: [id])
  lineageChildren  ScreenShareEvent[] @relation("ShareEventLineage")

  @@index([organizationId, mediaSessionId, createdAt]) // the session share timeline (013)
  @@index([organizationId, meetingId, createdAt])      // the per-meeting timeline (013)
  @@index([screenShareStateId, eventType, endedAt])    // active-share + pending-request scans
  @@index([screenShareStateId, requestState])          // host pending-request view (FR-010)
}
```

> **Append-only.** The service never updates a row's identity/action; a request
> outcome is modeled by updating *only* `requestState`/`decidedAt`/`decidedBy` on
> the original `REQUESTED` row (a bounded state transition, like 003's
> `LobbyArrival.state`) **and** appending the corresponding `REQUEST_GRANTED`/
> `REQUEST_DENIED`/`REQUEST_CANCELLED` event — so the immutable trail is complete
> and the live read has the current request state. Active-share end is likewise an
> `endedAt` set on the `STARTED` row **plus** an appended `STOPPED` event. 009's
> append-only trigger work targets the `AuditEvent` store; the domain
> `ScreenShareEvent` keeps the same no-destructive-edit discipline by convention.

---

## State machines

### Share-permission (per participant)

```text
            request-to-share (non-authorized)        host grant
  (no perm) ─────────────────────────────► PENDING ───────────► GRANTED ──► may start a share
      ▲   │                                   │   │  host deny                (subject to one-active-share)
      │   │ host grant (direct, no request)   │   └───────────► DENIED   ──► cannot share
      │   └───────────────────────────────────┘                              (may request again later)
      │                              requester cancel
      └──────────────── host revoke (GRANTED → no perm; stops a clearly-revoked in-progress share)
```

- Host always has permission (never needs a grant/request).
- `ALL_PARTICIPANTS` mode: every connected participant has permission (no grant row
  needed); switching back to `HOST_ONLY`/`EXPLICIT_GRANT` re-applies default-deny.
- Granting an already-cancelled/denied request, or revoking a non-existent grant,
  is an invalid transition → `409` (research C-XII), no state change.

### Active share (per room, one-active-share at MVP)

```text
  idle ──start (authorized)──► ACTIVE ──stop (presenter|host)──► idle
   ▲                            │  │                               │
   │   start by host            │  └─ presenter disconnects ───────┤ (sweeper ends → idle, recorded)
   │   (takeover) ──────────────┘  └─ source unavailable ──────────┤ (client stop → idle, recorded)
   │   start by non-host authorized while ACTIVE:
   └── policy=replace → end prior + start new (both recorded); policy=refuse → 409, stays ACTIVE (prior)
```

- The transition is a guarded compare-and-set on
  `ScreenShareState.activeShareEventId` (single winner under contention).
- At most one `ACTIVE` (`STARTED`/`TAKEN_OVER` with `endedAt IS NULL`) at MVP;
  the invariant is asserted by `us6-one-active-share.spec.ts`.

---

## Exports & tenant scoping

- **`packages/database/src/index.ts`** — re-export under a "Feature 005 — screen
  sharing" block:
  - values: `ScreenSharePermissionMode`, `ScreenShareContentType`,
    `ScreenShareEventType`;
  - types: `ScreenShareState`, `ScreenShareGrant`, `ScreenShareEvent`.
- **`packages/database/src/tenant.ts`** — add `'ScreenShareState'`,
  `'ScreenShareGrant'`, `'ScreenShareEvent'` to `TENANT_OWNED_MODELS` so the
  tenant client auto-scopes them on the staff/admin surfaces (Article VII). The
  public token-verified surfaces use the org-claim-scoped **raw** client (the 004
  split — guests have no `@OrgScoped` member request), scoping every query by the
  token's `org` claim.
- **`Organization`** gains three back-relations (`screenShareStates`,
  `screenShareGrants`, `screenShareEvents`) and **`MediaSession`** gains a
  `screenShareState ScreenShareState?` back-relation — additive relation fields
  only; no column on an existing model changes type or nullability.

---

## What this model deliberately does NOT store (Article IX, minimization)

- **No shared content** — no frames, thumbnails, window/tab titles, or URLs. Only
  the content **type** (screen|window|tab) is recorded.
- **No per-viewer pin** — pinning is client-only (research C-pin / FR-030); there
  is no pin table, column, or endpoint.
- **No recording artifacts** — whether the share is recorded is 008's; this model
  has no recording columns (it reads the 004 `recordingActive` flag via the
  `ShareRecordingPort`).
- **No annotation data** — V2; the open `ScreenShareEventType` + the
  `activeShareEventId` self-link are the only accommodations (FR-034), with zero
  annotation columns authored now.
