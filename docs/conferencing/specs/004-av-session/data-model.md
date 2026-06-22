# Phase 1 Data Model: Audio/Video Session Experience

Feature `004-av-session`. **Additive only** — no existing model is rewritten.
New models live in a clearly-headed block appended to
`packages/database/prisma/schema.prisma`, mirroring the per-feature comment-header
convention already used for features 001/002/003. One additive write is made to
an existing nullable column (`LobbyArrival.droppedAt`, already in the schema and
reserved by 003 for this feature). Conventions matched from the existing schema:
UUID `@id @default(uuid())`, denormalized `organizationId` as the tenant
boundary, `createdAt/updatedAt`, composite `@@index` with `organizationId` first,
string-default fields where 002/003 used them (e.g. `Meeting.layoutMode`,
`LobbyRoom.admissionPolicy`).

Migration: `pnpm --filter @repo/database migrate:dev -- --name media_session`.
Client regen is automatic (`postinstall`); `@repo/database/src/index.ts` re-exports
the new models/enums (see "Exports" below). No non-declarative SQL is required
for 004 (the append-only audit trigger is feature 009's).

---

## New enums

```prisma
/// The host-authoritative arrangement of the room (FR-021, C5). Default carried
/// from Meeting.layoutMode (002/011); identical across verticals (relabel = i18n).
enum MediaRoomMode {
  CONSULTATION  // speaker-first, one-to-few (FR-021)
  CLASS         // instructor spotlight
  PRIVATE       // one-to-one
  OBSERVATION   // assistants/trainees watch without disrupting
  LOW_BANDWIDTH // audio-first prioritization room-wide
}

/// A participant's media connection lifecycle (FR-033). Server-authoritative.
enum MediaConnectionState {
  CONNECTING    // credential issued; establishing media (FR-001)
  CONNECTED     // live in the room
  RECONNECTING  // transient drop; auto-reconnect within the bounded window (FR-017)
  DISCONNECTED  // left, or reconnect window elapsed (sets LobbyArrival.droppedAt, R9)
}

/// The role scope of a participant's media credential (FR-024, R7). Derived from
/// the resolved org role / admission capacity at mint time, not stored on identity.
enum MediaParticipantRole {
  HOST        // host/practitioner — publish + subscribe
  PARTICIPANT // ordinary participant/client — publish + subscribe
  OBSERVER    // assistant/trainee — subscribe-only, no disruptive publish (US6-AS3)
}
```

> `MediaRoomMode` is a Prisma enum (a fixed, host-set value). The wire/DTO and
> the LiveKit grant use the same names. Adding a vertical does **not** add enum
> values (Assumptions: the media model is identical across verticals).

---

## Model: `MediaSession`

The live media context for one meeting (or occurrence) — the unit participants
connect to and that mode/roster control acts on. One live session per
meeting+occurrence scope; created lazily on the first admitted media join (the
same lazy pattern as `LobbyRoom` in 003).

```prisma
/// MediaSession — the live media room for a meeting/occurrence (Key Entity
/// "Media Session (Room)"; FR-001, FR-021, FR-029). Tenant-scoped; distinct from
/// Meeting (002) and LobbyRoom (003).
model MediaSession {
  id             String        @id @default(uuid())
  organizationId String        // tenant boundary (FR-029)
  meetingId      String        // the owning meeting (002)
  occurrenceId   String?       // per-occurrence scope when the join was per-occurrence; null = whole meeting
  roomName       String        @unique // SFU room name: namespaced org+meeting(+occurrence) — never reused cross-org (R1/R7)
  mode           MediaRoomMode @default(CONSULTATION) // active room mode; seeded from Meeting.layoutMode (FR-021/FR-023)
  modeChangedByAccountId String? // last host who changed the mode (null = seeded default)
  modeChangedAt  DateTime?     // last mode change time (LWW marker, FR-023)
  recordingActive Boolean      @default(false) // RESERVED seam for feature 008's recording indicator (not driven here)
  startedAt      DateTime      @default(now()) // first admitted media join
  endedAt        DateTime?     // session closed (meeting ended / last participant gone)
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt

  organization Organization            @relation(fields: [organizationId], references: [id])
  participants ParticipantMediaState[]

  @@unique([meetingId, occurrenceId]) // one live session per meeting+occurrence scope (idempotent create)
  @@index([organizationId, meetingId])
  @@index([organizationId, endedAt]) // active-session scans
}
```

**Notes.**
- `roomName` is the SFU-facing identifier; computing it as
  `org_<orgId>__mtg_<meetingId>[__occ_<occurrenceId>]` guarantees no cross-org
  collision (Article VII) and is what the LiveKit grant scopes to (R7).
- `mode` defaults to `CONSULTATION` at the DB layer but is **seeded from
  `Meeting.layoutMode`** on lazy create (the meeting/template default, 002/011);
  `Meeting.layoutMode` is a free string today, so the service maps known values
  to the enum and falls back to `CONSULTATION` for `DEFAULT`/unknown.
- `recordingActive` is reserved for 008's indicator seam (documented, not driven
  by 004) — keeps the room-state DTO stable when 008 lands.
- `@@unique([meetingId, occurrenceId])` makes lazy creation idempotent under the
  first-join race (catch `P2002`, re-read — the same pattern as `LobbyRoom`).

---

## Model: `ParticipantMediaState`

One connected participant's authoritative state within a media session — the unit
reflected in the roster and broadcast to others (Key Entity "Participant Media
State"; FR-005/FR-007/FR-027/FR-033).

```prisma
/// ParticipantMediaState — one participant's live state in a MediaSession
/// (FR-004..FR-007, FR-013, FR-026, FR-027, FR-033). Server-authoritative;
/// broadcast to the room. Attributable to the resolved identity (001).
model ParticipantMediaState {
  id             String @id @default(uuid())
  organizationId String // tenant boundary (FR-029)
  mediaSessionId String

  // Resolved identity (feature 001) — exactly one of the two id columns is set,
  // and resolvedIdentityKey mirrors the LobbyArrival key for the join (R6).
  resolvedIdentityKey String  // 'acct:<id>' | 'guest:<id>' — links to the admitted LobbyArrival
  accountId           String? // member participant
  guestIdentityId     String? // participant-link / guest participant (001 GuestIdentity)
  lobbyArrivalId      String? // the admitted arrival this media presence derives from (003 handoff)

  displayName     String               // claimed name for the roster (FR-026)
  participantRole MediaParticipantRole // credential scope used (FR-024/R7)

  connectionState MediaConnectionState @default(CONNECTING) // FR-033 lifecycle
  micMuted        Boolean              @default(true)  // self-controlled; default muted on entry (privacy, FR-004/FR-006)
  cameraOn        Boolean              @default(false) // self-controlled; camera not mandatory (FR-002)
  hasMicCapability Boolean             @default(true)  // false = listen-only (no mic device, FR-002)
  qualityLevel    String               @default("UNKNOWN") // coarse quality bucket: GOOD|FAIR|POOR|UNKNOWN (FR-013) — non-PII, non-content
  audioFirst      Boolean              @default(false) // true = low-bandwidth audio-first state (FR-015)

  credentialIssuedAt DateTime? // when the latest media token was minted (FR-024) — token itself is never stored
  credentialExpiresAt DateTime? // expiry of the latest token (FR-025)
  joinedAt        DateTime  @default(now())
  lastSeenAt      DateTime  @default(now()) // heartbeat; drives reconnect-window + phantom reconciliation (R9, FR-027)
  droppedAt       DateTime? // ungraceful drop marker (mirrors LobbyArrival.droppedAt write, R9)
  leftAt          DateTime? // clean leave
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  organization Organization  @relation(fields: [organizationId], references: [id])
  mediaSession MediaSession  @relation(fields: [mediaSessionId], references: [id], onDelete: Cascade)
  guestIdentity GuestIdentity? @relation(fields: [guestIdentityId], references: [id])

  @@unique([mediaSessionId, resolvedIdentityKey]) // one live presence per identity per session (idempotent connect, FR-027)
  @@index([organizationId, mediaSessionId, connectionState]) // roster render + per-session counts (FR-027/FR-028)
  @@index([connectionState, lastSeenAt]) // reconcile sweeper claim (R9/FR-027)
  @@index([guestIdentityId])
}
```

**Notes.**
- **No token is ever persisted** — only issuance/expiry timestamps. The token is
  redacted in logs (Article XIII) and never stored (FR-025 spirit; minimization
  Article IX).
- `micMuted` defaults `true` and `cameraOn` defaults `false` on entry — a privacy
  default (a participant is muted/camera-off until they act, consistent with
  FR-004/FR-006 self-control). The actual outgoing media is enforced at the SFU
  by the client; this row is the authoritative *broadcast* state others see
  (FR-005/FR-007).
- `qualityLevel` is a coarse non-PII bucket for the indicator (FR-013) and the
  host's per-participant view; the precise numeric quality is telemetry (018),
  never stored here.
- `@@unique([mediaSessionId, resolvedIdentityKey])` makes connect idempotent: a
  reconnect updates the existing row (CONNECTING/RECONNECTING → CONNECTED), it
  never creates a duplicate (FR-027 — no phantom/duplicate roster entry).
- `lobbyArrivalId` ties the media presence back to the admitting `LobbyArrival`
  so the reconcile sweeper can stamp the matching `LobbyArrival.droppedAt` (R9).

---

## Existing-model touches (additive)

### `Organization` — add back-relations (additive, no behavior change)

```prisma
// Feature 004 back-relations (additive).
mediaSessions          MediaSession[]
participantMediaStates ParticipantMediaState[]
```

### `GuestIdentity` — add back-relation (additive)

```prisma
mediaStates ParticipantMediaState[] // feature 004 (back-relation for guestIdentityId FK)
```

### `LobbyArrival.droppedAt` — **no schema change; new WRITE**

`LobbyArrival.droppedAt` (`DateTime?`) already exists (003) and is documented
"admitted participant lost connection (enables fast-path, C3)". 004 is the writer:
on ungraceful media drop / reconnect-window elapse, the service/sweeper sets
`droppedAt = now()` on the corresponding `LobbyArrival` (looked up via
`ParticipantMediaState.lobbyArrivalId`). 003's `tryReadmission()` then fast-paths
a subsequent `beginWaiting` to `READMISSION`. **No column is added or altered.**

### `Meeting.layoutMode` — **read only**

`Meeting.layoutMode` (`String @default("DEFAULT")`, added by 002 "default handed
to feature 004") is read at lazy `MediaSession` create to seed `mode`. Not
written by 004 (the host changes the *session* mode, not the meeting default).

---

## Participant media lifecycle (FR-033 state machine)

```text
          (admission-gated mint, R6/R7)
ADMITTED ───────────────────────────────▶ CONNECTING
 (003)                                        │  media established
                                              ▼
                                          CONNECTED ◀───────────┐
                                          │   │   │             │ reconnect within
            self-control (FR-004, no audit)│   │   │ transient  │ MEDIA_RECONNECT_WINDOW_SEC
       micMuted/cameraOn/audioFirst toggle ┘   │   │ drop        │ (presence preserved)
                                              │   ▼             │
                                              │ RECONNECTING ───┘
                                              │   │ window elapses (sweeper, R9)
                                clean leave   │   ▼
                                              ▼ DISCONNECTED  ──▶ sets LobbyArrival.droppedAt
                                          DISCONNECTED            ──▶ 003 fast-path READMISSION on rejoin
```

**Valid transitions / guards (rejected transitions → typed `409
INVALID_MEDIA_STATE`, no change):**
- Mint credential: requires the caller's `LobbyArrival.state === 'ADMITTED'`
  (else `403 NOT_ADMITTED`, recorded). Creates/updates the row to `CONNECTING`.
- `CONNECTING → CONNECTED`: media established (connect confirmation via
  `POST /session/:meetingId/connect`; also carries `hasMicCapability` → `listenOnly`).
- `CONNECTED ↔ CONNECTED` self-state: `micMuted`, `cameraOn`, `audioFirst`,
  `qualityLevel` updates — high-frequency, telemetry not audit (C8).
- `CONNECTED → RECONNECTING → CONNECTED`: transient drop + recovery within the
  window; presence preserved (FR-017); `RECONNECTING` is set by the client signal
  (`POST /session/:meetingId/connect { connectionState: 'RECONNECTING' }`) or
  inferred from a stale heartbeat short of the window.
- `* → DISCONNECTED`: clean leave (`leftAt`) or window elapse (sweeper sets
  `droppedAt`); idempotent.
- Publishing media without a valid credential, or by an `OBSERVER`, is refused at
  the SFU (grant) and any control attempt is rejected (`403`/`409`) — FR-033.

---

## Tenant scoping (Article VII / FR-029)

- Both new models carry `organizationId` and every `@@index` leads with it.
- **Member/staff surfaces** (`session-admin.controller.ts` — observation of
  own-meeting roster/quality) go through `TenantPrismaService` (request-scoped,
  org resolved by the guard) — handlers never supply the orgId.
- **Public token-verified surfaces** (mint token, room state, leave, mode
  change) scope by the token's `org` claim via the **raw `PrismaClient`**
  (guests/link-hosts have no member request) — the exact split 003 uses
  (`LobbyService` uses raw + token `org`; `AdmissionService` uses
  `TenantPrismaService`). Every query is filtered by `organizationId` from the
  verified token; a foreign org id is unreachable.
- The SFU `roomName` is org-namespaced and a token grants exactly one room, so
  one org can never see/act on another's media session (Article VII on the wire).

---

## Exports (`packages/database/src/index.ts`, additive)

```ts
// Feature 004 — audio/video session experience.
export {
  MediaRoomMode,
  MediaConnectionState,
  MediaParticipantRole,
} from './generated/prisma/client.js';
export type {
  MediaSession,
  ParticipantMediaState,
} from './generated/prisma/client.js';
```

`createTenantClient` / `TENANT_OWNED_MODELS` (in `packages/database/src/tenant.ts`)
must include `mediaSession` and `participantMediaState` so the tenant client
scopes them (matches how 002/003 models were added to the tenant allowlist).
