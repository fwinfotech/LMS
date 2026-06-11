# Contract: Room state & lock (member — host)

Conventions & codes: [README.md](./README.md). Design: research R3/R7; spec FR-011..FR-015, FR-003;
US2, US7; Clarifications C6.

Member control plane: Bearer **access token** + `@OrgScoped()` under
`/orgs/:orgId/meetings/:meetingId/lobby`.

---

### GET /orgs/:orgId/meetings/:meetingId/lobby/room

Read the room's admission state. Permission: `lobby:read`.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "room": RoomStateDto }` | current state. |
| 404 | `NOT_FOUND` | unknown/foreign meeting. |

`RoomStateDto = { meetingId, admissionPolicy: "WAITING_ROOM"|"OPEN", locked, lockedAt: string|null, lockedByAccountId: string|null, hostPresent: boolean, waitingCount, admittedCount, capacity: number|null }`.
`admissionPolicy` is the value carried from the meeting (002/011, FR-003); `OPEN` means arrivals are
not held (entry still recorded for the timeline). `capacity` comes from `RoomCapacityPort` (R8; null =
no cap). When the room row does not yet exist, the server returns the meeting's default policy with
`locked: false, hostPresent: false` (lazy creation on first control action / arrival).

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/room/lock

Lock the room (host-present control — C6). Permission: `lobby:lock`. Idempotent: locking an
already-locked room returns 200 with the current state and no new audit event.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "room": RoomStateDto }` `locked: true` | room locked; new arrivals are now refused `ROOM_LOCKED` (FR-011/FR-012). Already-waiting arrivals remain actionable (FR-013). |
| 409 | `INVALID_LOBBY_STATE` | lock attempted before a host is present (`hostPresent: false`) — disallowed and **recorded** with a clear reason (US2-AS6, C6). |
| 403 | `PERMISSION_DENIED` | lacks `lobby:lock` (assistants/auditors never can — FR-031). |
| 404 | `NOT_FOUND` | unknown/foreign meeting. |

**Audit**: `lobby.room_locked` (actor, timestamp; before `locked:false` after `locked:true`) (FR-014).
The lock **overrides auto-admit** (FR-015): once locked, an arrival that would match an admit rule is
refused `ROOM_LOCKED` (enforced by the engine precedence, R3/C1).

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/room/unlock

Unlock the room. Permission: `lobby:lock`. Idempotent.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "room": RoomStateDto }` `locked: false` | normal admission resumes; subsequent arrivals are held again (FR-014/US2-AS4). |
| 403 | `PERMISSION_DENIED` | lacks `lobby:lock`. |
| 404 | `NOT_FOUND` | unknown/foreign meeting. |

**Audit**: `lobby.room_unlocked`.

---

### POST /orgs/:orgId/meetings/:meetingId/lobby/room/host-present

Mark a host as present in the meeting (sets `hostPresentAt`), enabling the lock control and the
arrival notification fan-in (C6, FR-021). Called when a host joins (member access token, or after the
link-joined host exchanges their `meeting_host` token). Permission: `lobby:read` (a host reading their
own room) — host-only by role at the service layer.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "room": RoomStateDto }` `hostPresent: true` | host presence recorded; pending arrivals' "someone waiting" intents may now fan out (FR-021). Idempotent. |
| 403 | `PERMISSION_DENIED` | caller is not a host/owner/admin. |
| 404 | `NOT_FOUND` | unknown/foreign meeting. |

**Audit**: host presence is recorded as part of the session timeline at the admission boundary
(no dedicated trust-relevant state change beyond enabling lock); no separate audit action is added.

---

### Lock semantics invariants (SC-004, C6)

- A locked room refuses **new** arrivals with the typed `ROOM_LOCKED` (409) and never queues or
  connects them (SC-004) — distinct from `DENIED`/`MEETING_ENDED`/generic error.
- Locking does **not** retroactively deny people already waiting; they stay individually actionable
  (FR-013/SC-004).
- Lock is a host-present control; before any host is present, lock is `INVALID_LOBBY_STATE` and
  recorded (C6).
