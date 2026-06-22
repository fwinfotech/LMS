# Contract: Session room — state, roster, self-state, mode change, leave

Control-plane HTTP for the live room. The socket is push-only; **every
authoritative write is one of these REST endpoints**, after which the gateway
re-emits the committed delta (R8). All paths under `/session`.

Auth models:
- **Participant/host (token-verified, `@Public()`)**: `sessionToken` in body or
  `Authorization: Bearer <token>` for GETs (the lobby's pattern). Used for
  connect confirmation, self-state, leave, room state as the participant sees it.
- **Host-authoritative (token-verified, `@Public()`)**: mode change re-checks the
  token's role in-handler (host only; default-deny + recorded otherwise — R5).
- **Member observation (`@OrgScoped` + `@RequirePermission('session:read')`)**:
  staff read of the roster/quality for an owned meeting (host own-scope enforced
  at the service layer, like 003). Read-only.

---

## GET `/session/:meetingId/room`

The participant's authoritative view of the room: active mode, their own
credential/role, and the live roster. Mirrors `GET /lobby/arrivals/me` auth
(Bearer session token).

**Auth**: `@Public()`; `Authorization: Bearer <guest_session|meeting_host>`.

### Response `200 OK` — `SessionRoomDto`

| Field | Type | Notes |
|---|---|---|
| `meetingId` | string | |
| `mediaSessionId` | string \| null | null if no live session yet (no one has joined media). |
| `mode` | enum `MediaRoomMode` | Active mode (FR-021/FR-030). |
| `recordingActive` | boolean | Reserved 008 seam; always `false` here. |
| `selfRole` | enum `HOST\|PARTICIPANT\|OBSERVER` | The caller's media role. |
| `roster` | `RosterEntryDto[]` | Currently-connected participants (FR-027). |
| `capacity` | number \| null | Configured cap (015/002 seam) or null. |
| `connectedCount` | number | Count of `CONNECTED`/`RECONNECTING` participants. |

### `RosterEntryDto`

| Field | Type | Notes |
|---|---|---|
| `participantId` | string (uuid) | `ParticipantMediaState.id`. |
| `displayName` | string | Claimed name (FR-026). |
| `role` | enum `HOST\|PARTICIPANT\|OBSERVER` | |
| `connectionState` | enum `CONNECTING\|CONNECTED\|RECONNECTING\|DISCONNECTED` | |
| `micMuted` | boolean | Authoritative broadcast state (FR-005/FR-007). |
| `cameraOn` | boolean | |
| `listenOnly` | boolean | `true` when the participant has no mic capability (FR-002). |
| `qualityLevel` | enum `GOOD\|FAIR\|POOR\|UNKNOWN` | Coarse quality (FR-013); the host sees per-participant quality, a participant sees others' coarse state + their own. |

**Errors**: `403 INVALID_TOKEN`; `404 NOT_FOUND` (meeting not visible to this
token's org).

---

## POST `/session/:meetingId/connect`  — connect confirmation + liveness signal

The caller confirms its media plane is established (or reports a transient
reconnect) for the credential it minted via [media-access.md](./media-access.md).
This is the single REST write that drives the `CONNECTING → CONNECTED` and
`CONNECTED ↔ RECONNECTING` lifecycle transitions (FR-001/FR-017/FR-033) — R8 lists
**connect** among the REST writes (the socket carries no mutations). High-frequency
liveness/lifecycle, self-only — **telemetry, not audit** (C8). The caller can only
ever transition its own row (resolved from the token identity; no `participantId`).

**Auth**: `@Public()`; `sessionToken` in body. The handler resolves the caller's
`ParticipantMediaState` from the token identity.

### Request body — `ConnectSessionDto`

| Field | Type | Required | Notes |
|---|---|---|---|
| `sessionToken` | string (JWT) | yes | The `guest_session`/`meeting_host` token used at mint. |
| `connectionState` | enum `CONNECTED\|RECONNECTING` | no | The lifecycle state the client is reporting; default `CONNECTED` (a fresh connect confirmation). `RECONNECTING` reports a transient drop within the window (presence preserved; never `DISCONNECTED` from the client — that is server-authoritative via the sweeper, R9). |
| `hasMicCapability` | boolean | no | `false` when the participant has no usable microphone device → the roster shows them `listenOnly` (FR-002). Defaults to the row's current value (so a reconnect need not resend it). |

### Response `200 OK` — `RosterEntryDto` (the caller's updated entry)

**Side effects**: guarded transition of the caller's row
(`CONNECTING → CONNECTED`, or `CONNECTED ↔ RECONNECTING`), refresh `lastSeenAt`,
set `hasMicCapability`/`listenOnly` when provided; the gateway re-emits a
`participant_joined` delta on the first `CONNECTED` and a `participant_state` delta
on a reconnect-state flip (FR-005/FR-007/FR-017). Emits PII-free
connect/reconnect telemetry via `TelemetryPort`. **No audit event** (routine).

**Errors**: `403 INVALID_TOKEN`; `404 NOT_FOUND` (caller has no
`ParticipantMediaState` — must mint a token first); `409 INVALID_MEDIA_STATE`
(e.g. confirming connect on a `DISCONNECTED`/terminal row — no change).

---

## PATCH `/session/:meetingId/self`

A participant updates **their own** media state (FR-004/FR-006). High-frequency,
self-only — **telemetry, not audit** (C8). Self-control is absolute: this only
ever sets the caller's own row; no field can target another participant.

**Auth**: `@Public()`; `sessionToken` in body. The handler resolves the caller's
`ParticipantMediaState` from the token identity; a caller can never address
another row (no `participantId` is accepted).

### Request body — `UpdateSelfStateDto`

| Field | Type | Required | Notes |
|---|---|---|---|
| `sessionToken` | string (JWT) | yes | participant/host session token. |
| `micMuted` | boolean | no | Self mute/unmute (FR-004). |
| `cameraOn` | boolean | no | Self camera on/off (FR-004). |
| `audioFirst` | boolean | no | Enter/leave low-bandwidth audio-first state (FR-015). |
| `qualityLevel` | enum `GOOD\|FAIR\|POOR\|UNKNOWN` | no | Client-reported coarse quality for the indicator (FR-013). |
| `noiseSuppression` | boolean | no | Outgoing noise-suppression preference (US7/FR-001..FR-003 of US7). Stored only as the participant's session preference; suppression is applied client-side. |

### Response `200 OK` — `RosterEntryDto` (the caller's updated entry)

**Side effects**: updates the caller's row; gateway re-emits a `participant_state`
delta to the room so others see the new mute/camera state promptly (SC-002).
Emits PII-free telemetry (state-change counters) via `TelemetryPort`. **No audit
event.**

**Errors**: `403 INVALID_TOKEN`; `404 NOT_FOUND` (caller not in the session —
must mint a token / connect first); `409 INVALID_MEDIA_STATE` (e.g. an observer
attempting to set `cameraOn=true`/`micMuted=false` — observers cannot publish;
recorded only if it constitutes a control attempt, otherwise rejected as a no-op
409, FR-033/US6-AS3 edge case).

---

## POST `/session/:meetingId/leave`

Clean leave (FR-027): mark the caller's `ParticipantMediaState` `DISCONNECTED`
(`leftAt`), and — because a clean leave should also free the admitted slot for a
later rejoin — set the corresponding `LobbyArrival.droppedAt` so a return is
treated by 003's re-admission rule (R9). Idempotent (leaving when already gone is
a 204 no-op).

**Auth**: `@Public()`; `sessionToken` in body.

### Request body — `LeaveSessionDto`
| Field | Type | Required |
|---|---|---|
| `sessionToken` | string (JWT) | yes |

### Response `204 No Content`

**Side effects**: gateway re-emits a `participant_left` delta; PII-free reconnect
telemetry (`leave`) emitted. No audit (routine).

---

## POST `/session/:meetingId/mode`  — host-authoritative (FR-021/FR-022/FR-023)

Set the room's active mode. **Host only** (or a role the org/template explicitly
permits — default-deny otherwise). Authorized + **audited** control action.
Concurrent changes resolve **last-write-wins** via a guarded compare-and-set; the
room never lands in a contradictory mode (FR-023).

**Auth**: `@Public()`; `sessionToken` in body. The handler verifies the token is
a `meeting_host` token (or a member with an explicit permission) **in-handler**;
a non-host attempt → `403 PERMISSION_DENIED`, recorded `media.mode_change_denied`
(default-deny).

### Request body — `SetRoomModeDto`

| Field | Type | Required | Notes |
|---|---|---|---|
| `sessionToken` | string (JWT) | yes | Must resolve to a host (or permitted role). |
| `mode` | enum `MediaRoomMode` | yes | One of consultation/class/private/observation/low-bandwidth. |
| `expectedMode` | enum `MediaRoomMode` | no | Optional optimistic concurrency hint; when present and it does not match the current mode, the server still applies LWW but echoes the prior mode so the client can reconcile (FR-023). |

### Response `200 OK` — `RoomModeDto`

| Field | Type | Notes |
|---|---|---|
| `meetingId` | string | |
| `mode` | enum `MediaRoomMode` | The now-active mode. |
| `previousMode` | enum `MediaRoomMode` | The mode before this change. |
| `changedByActor` | string | `host:<accountId>` or `host:link` for a link host. |
| `changedAt` | string (date-time) | |
| `correlationId` | string | |

**Side effects**: guarded `updateMany(where:{ id, mode: <current> } ...)`-style
compare-and-set on `MediaSession.mode` (LWW; a losing concurrent writer re-reads
and converges); records audit `media.mode_changed` (old→new, actor, correlation);
gateway broadcasts a `mode_changed` delta to the whole room so all participants
converge promptly (SC-008). Setting `LOW_BANDWIDTH` applies audio-first room-wide;
setting a video-heavy mode never forces a degraded participant above their
sustainable quality (each participant still receives only what their link
sustains — Edge Cases).

### Errors

| Status | Code | When |
|---|---|---|
| 403 | `INVALID_TOKEN` | Token invalid. |
| 403 | `PERMISSION_DENIED` | Caller is not a host / not permitted. **Recorded** `media.mode_change_denied`. |
| 404 | `NOT_FOUND` | Meeting/session not visible to this org. |
| 409 | `INVALID_MEDIA_STATE` | Session is ended/terminal — mode change is meaningless. |

---

## GET `/orgs/:orgId/session/:meetingId/roster`  — member observation (staff)

A staff member (Owner/Admin org-wide; Host for own meetings) reads the live
roster + per-participant quality for monitoring. **Read-only.**

**Auth**: `@OrgScoped` + `@RequirePermission('session:read')`. Host own-meeting
scope enforced at the service layer (like 003's `assertOwnMeetingScope`); a HOST
addressing another host's meeting gets `404` (indistinguishable, FR-010 pattern).
Data via `TenantPrismaService` (Article VII).

### Response `200 OK` — `SessionRosterDto`

| Field | Type | Notes |
|---|---|---|
| `meetingId` | string | |
| `mode` | enum `MediaRoomMode` | |
| `roster` | `RosterEntryDto[]` | Same shape; the host sees per-participant `qualityLevel` (FR-013). |
| `connectedCount` | number | |

**Errors**: `403 PERMISSION_DENIED` (no `session:read`); `404 NOT_FOUND`
(foreign org / not own meeting); `403 MFA_ENROLLMENT_REQUIRED` is **not** applied
(`session:read` is non-privileged, like `lobby:read`).
