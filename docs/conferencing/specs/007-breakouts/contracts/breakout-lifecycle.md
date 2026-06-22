# Contract: Breakout lifecycle (open / read / create-room / auto-assign / close)

Controller: `apps/api/src/breakout/breakout.controller.ts` (PUBLIC, token-verified
in-handler). Service: `breakout.service.ts`. All write endpoints are
**host-authorized (default-deny)**; the read endpoint is available to any entitled
participant (their own meeting's state, membership-scoped where applicable).

DTO source: `apps/api/src/breakout/dto/breakout.dto.ts`. Enums on the wire:
`BreakoutSessionStatus`, `BreakoutRoomStatus` (mirror the Prisma enums).

---

## `POST /session/:meetingId/breakouts` — open breakouts (create + name rooms)

Open a breakout session under the live parent room and create the named rooms in one
call (FR-001). Host-only.

**Request body**
```ts
interface OpenBreakoutsRequest {
  sessionToken: string;               // the 002 host session token (in-body, the 006 write pattern)
  rooms: { name: string }[];          // >= 2 (FR-001); each name 1..120 chars
  timer?: { durationSec: number };    // optional time limit (FR-012); 30..86400
}
```

**Response `201`**
```ts
interface BreakoutStateDto {
  meetingId: string;
  breakoutSessionId: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;                   // ISO
  rooms: BreakoutRoomDto[];
  timer: BreakoutTimerDto | null;     // null when untimed
  inheritedPolicy: InheritedPolicyDto; // read-through recording/consent/sharing (R10)
  // host-only fields (omitted for a participant read): the full membership map.
  memberships?: BreakoutMembershipDto[];
}

interface BreakoutRoomDto {
  id: string;
  name: string;
  status: 'OPEN' | 'CLOSED';
  sequence: number;
  memberCount: number;
}

interface InheritedPolicyDto {
  recordingActive: boolean;           // inherited from the parent (008 seam; safe default false)
  consentRequired: boolean;           // inherited from the parent (012 seam; safe default false)
  sharePermissionMode: 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS'; // parent's (005)
  // No per-breakout override exists — these are READ-THROUGH (FR-019/FR-020).
}
```

**Errors** — `403 BREAKOUT_NOT_PERMITTED` (non-host; recorded); `409
BREAKOUT_TOO_FEW_ROOMS` (< 2); `409 MEDIA_SESSION_NOT_ACTIVE` (room not live);
`409 BREAKOUT_ALREADY_OPEN` (a session is already OPEN — close it first); `409
MEETING_ENDED`/`MEETING_CANCELLED`. See [errors.md](./errors.md).

**Audit** — `breakout.opened` (actor host, target meeting/session) + one
`breakout.room_created` per room. `BreakoutEvent` OPENED + ROOM_CREATED rows.

---

## `GET /session/:meetingId/breakouts` — read breakout state

Auth: `Authorization: Bearer <session-token>` (the read-endpoint header convention).
The authoritative breakout layout (FR-024). A **host** sees all rooms + the full
membership map + pending timer. A **participant** sees the rooms (names + counts),
the timer (remaining time), the inherited policy, and **their own** placement (via
`GET …/breakouts/me`, see [breakout-membership.md](./breakout-membership.md)) — never
another breakout's membership (confidentiality, FR-015).

**Response `200`** — `BreakoutStateDto` (host: `memberships` populated; participant:
`memberships` omitted). When no breakout session is OPEN, returns
`{ status: 'CLOSED', rooms: [], timer: null, … }` (a closed/never-opened state).

**Errors** — `403 INVALID_TOKEN`; `404 NOT_FOUND` (wrong meeting for the token).

---

## `POST /session/:meetingId/breakouts/rooms` — create an additional room

Add a room to an already-open session (FR-001 — the host can grow the layout).
Host-only.

**Request** `{ sessionToken: string; name: string }` — **Response `201`** `BreakoutRoomDto`.

**Errors** — `403 BREAKOUT_NOT_PERMITTED`; `409 BREAKOUT_NOT_OPEN` (no open
session). **Audit** — `breakout.room_created`; `BreakoutEvent` ROOM_CREATED.

---

## `POST /session/:meetingId/breakouts/auto-assign` — auto-assign participants

Distribute participants across the open rooms in one action (FR-010). Host-only.
Two mutually-exclusive strategies:

**Request body** (`sessionToken` on each arm — the in-body host token; exactly one of
`strategy`/`groups` present, both/neither → `422`):
```ts
type AutoAssignRequest =
  | { sessionToken: string; strategy: 'EVEN' }                                   // round-robin connected non-host participants
  | { sessionToken: string; groups: { roomId: string; participantIds: string[] }[] }; // supplied grouping
```

**Response `200`** — `BreakoutStateDto` (host view, memberships populated) — plus
the per-participant **target-room credentials** the moved participants need:
```ts
interface AutoAssignResultDto extends BreakoutStateDto {
  placements: {
    participantId: string;
    roomId: string;
    // The moved participant fetches their own credential via GET …/breakouts/me
    // (the credential is identity-scoped, never returned in a host-visible bulk list).
  }[];
}
```
> The host call returns *placements* (who→where) but **not** other participants'
> credentials; each placed participant obtains their own target-room credential from
> `GET …/breakouts/me` (identity-scoped; default-deny on the wire — a host never
> receives another's media token).

**Errors** — `403 BREAKOUT_NOT_PERMITTED`; `409 BREAKOUT_NOT_OPEN`; `409
BREAKOUT_CLOSED` (a supplied `roomId` is closed); `422` validation (both/neither
strategy). **Audit** — `breakout.auto_assigned` (newValue carries the placement
list) + a `BreakoutEvent` ASSIGNED/MOVED per placement.

---

## `DELETE /session/:meetingId/breakouts` — close breakouts (return all)

End the breakout session and return **every** member to the main room in one action
(FR-006). Host-only. The same path the timer-driven auto-return uses (R4). Idempotent
(a second call on an already-closed session is a no-op `200`).

**Request body** `{ sessionToken: string }` (`CloseBreakoutsRequest` — the in-body
host token; DELETE carries the body the 006 way).

**Response `200`**
```ts
interface ReturnAllResultDto {
  meetingId: string;
  breakoutSessionId: string;
  status: 'CLOSED';
  closedAt: string;                   // ISO
  returnedCount: number;              // members re-credentialed back to the main room
  // Each returned participant fetches their MAIN-room credential via the 004
  // POST /session/:meetingId/token (or GET …/breakouts/me reports roomId=null).
}
```

**Errors** — `403 BREAKOUT_NOT_PERMITTED` (non-host; recorded). **Audit** —
`breakout.closed` + `breakout.returned_all` (actor host); `BreakoutEvent`
RETURNED_ALL + CLOSED. (Timer-driven close emits the same with `actorType=SYSTEM`.)

**No-stranded guarantee** — return-all flips `status OPEN→CLOSED` (guarded), sets
every membership `roomId=null`, and closes every room; a member who is mid-move or
briefly disconnected reconciles to the main room on reconnect (the row is truth,
R6). Zero participants remain in a closed room (SC-003).
