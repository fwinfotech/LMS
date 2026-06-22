# Contract: Arrivals (public — participant & link-joined host)

Conventions & codes: [README.md](./README.md). Design: research R3/R4/R6/R7/R13; spec
FR-001..FR-005, FR-018a, FR-022, FR-023, FR-026; US1, US3, US5, US6.

These endpoints are `@Public()` and authenticate by the **feature-002 session token** in the request
body/header verified in-handler via `TokenService` (R6) — `guest_session` for a participant,
`meeting_host` for a host who joined via link. They are the bridge from feature-002 `/join/*` into
the lobby. No member access token, no `@OrgScoped`.

---

### POST /lobby/arrivals

Begin (or resume) waiting for the meeting carried by the session token. This is the call the
participant view makes immediately after `POST /join/participant` (002). The admission engine (R3)
runs server-side and the response tells the client which typed outcome occurred.

**Auth**: body `sessionToken` = a `guest_session` or `meeting_host` token (verified in-handler).

**Request**

```jsonc
{ "sessionToken": "<guest_session | meeting_host JWT>",
  "reasonForVisit": "Follow-up appointment" }   // optional; never blocks (FR-026)
```

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "arrival": ArrivalSelfDto }` with `state: "WAITING"` | held in the waiting room (default-deny / no matching auto-admit rule) (FR-001). De-duplicated: a second concurrent call returns the **same** live arrival, not a duplicate (FR-004). |
| 201 | `{ "arrival": ArrivalSelfDto }` with `state: "ADMITTED"` | a matching auto-admit rule admitted them with no host action (FR-016, US3-AS1); **or** the meeting's admission policy is `OPEN` so there is no waiting room and the arrival proceeds directly while the entry is still recorded for the timeline (FR-003, engine `PROCEED_OPEN`); **or** the re-admission fast-path applied (`readmission: true`, FR-023/US5-AS1). `mediaHandoff` carries the seam payload for feature 004 (C7). |
| 409 | `ROOM_LOCKED` | the room is locked — refused, **not** queued (FR-012, US2-AS2, C6). Distinct typed outcome. |
| 409 | `LOBBY_CAPACITY_REACHED` | an auto-admit/fast-path admit would exceed a configured capacity (FR-034). |
| 409 | `MEETING_NOT_STARTED` / `MEETING_ENDED` / `MEETING_CANCELLED` | outside the join window or terminal (window owned by 002; body carries `startsAt`+`timezone`) (FR-022, US5-AS3). |
| 403 | `INVALID_TOKEN` | session token bad/expired (re-run the 002 join). |

`ArrivalSelfDto = { id, state, inviteStatus, reasonForVisit: string|null, arrivedAt, admittedAt: string|null, readmission, positionInQueue: number|null, mediaHandoff: MediaHandoffDto|null }`.
`positionInQueue` is the 1-based FIFO position while `WAITING` (null once decided) — drives the
participant "you are #N" status (FR-002/FR-019). `mediaHandoff` is non-null only when `ADMITTED`:
`{ meetingId, occurrenceId: string|null, admittedAt }` — the precondition feature 004 requires before
establishing media (C7); 003 does **not** mint media/SFU tokens.

**Audit**: `lobby.arrival_waiting` on hold; `lobby.auto_admitted` (SYSTEM, `matchedRuleId`) or
`lobby.readmitted` on admit; `lobby.action_denied` is **not** used for `ROOM_LOCKED` (that is a normal
typed refusal recorded as the arrival's refusal, not an authz denial). Refusals on the window record
`guest.entry_refused` (reusing the 001 event) with reason.

---

### GET /lobby/arrivals/me

Poll own waiting status (the REST fallback when the socket is unavailable — R2; also refreshes
`lastSeenAt` so the idle sweep does not mark a live participant `LEFT`, R12). The participant view
prefers the socket `arrival:state` event and falls back to this poll.

**Auth**: `Authorization: Bearer <guest_session | meeting_host token>` (verified in-handler).

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "arrival": ArrivalSelfDto }` | current state (WAITING with live `positionInQueue`, or ADMITTED with `mediaHandoff`, or DENIED with a clear "not admitted" state, or LEFT) (FR-002). |
| 404 | `NOT_FOUND` | no arrival for this identity/meeting (never created, or cleared). |
| 403 | `INVALID_TOKEN` | bad/expired session token. |

A `DENIED` arrival sees `state: "DENIED"` so the client renders the "not admitted" message; a fresh
`POST /lobby/arrivals` returns them to `WAITING` (never auto-admitted on the old link — FR-009/US1-AS5).

---

### POST /lobby/arrivals/leave

Voluntary abandon (closing the waiting view). Best-effort; the idle sweep (R12) is the guarantee.

**Auth**: body `sessionToken` (verified in-handler).

| Status | Body / code | When |
|---|---|---|
| 204 | — | a `WAITING` arrival is marked `LEFT`; the host queue updates (FR-005). Idempotent: leaving an already-terminal arrival is a no-op 204. |
| 403 | `INVALID_TOKEN` | bad/expired session token. |

**Audit**: `lobby.left` (actor = the guest/host identity).

---

### Invariants (SC-001, SC-003, SC-009)

- A meeting whose policy requires admission **never** returns `state: "ADMITTED"` from
  `POST /lobby/arrivals` unless an auto-admit rule matched or the re-admission fast-path applied — no
  arrival reaches `mediaHandoff` without a recorded admission (SC-001).
- A `DENIED` arrival is never auto-admitted by re-presenting the original link (SC-003/FR-009).
- A previously-admitted reconnect inside the window is `readmission: true` and skips the queue when
  unlocked; locked ⇒ `ROOM_LOCKED` (SC-009/US5-AS1/AS2).
