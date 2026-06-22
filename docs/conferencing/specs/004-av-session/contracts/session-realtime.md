# Contract: `/session` real-time gateway (push-only)

A socket.io gateway on the `/session` namespace, mirroring 003's `/lobby`
gateway. It propagates server-authoritative control-state deltas to entitled
participants in real time (FR-030). It **carries no mutations** — every
authoritative write is a REST endpoint (see [session-room.md](./session-room.md))
that commits and then the gateway re-emits the committed delta; clients treat REST
as truth and use the socket as a hint (reconcile by refetch/cache-invalidation,
the `use-lobby-socket.ts` pattern). Mounted only when
`SESSION_REALTIME_ENABLED=true`; when off, the REST poll is the fallback.

This channel is intentionally outside the OpenAPI HTTP contract (socket.io is not
HTTP request/response). **This document is the contract** for the channel
(Article XI is satisfied for the HTTP surface by OpenAPI; the realtime surface is
specified here, as 003 did).

---

## Handshake & authorization (default-deny, Article VI)

`io('<api>/session', { auth: { token } })`. On connect the gateway resolves the
principal from the token, DB-/token-authoritatively (exactly like the HTTP
guards):

| Token | Principal | Rooms joined |
|---|---|---|
| `meeting_host` | host for that meeting | `session:<meetingId>` (control) + host/staff channel |
| `guest_session` | participant scoped to their arrival's meeting | `session:<meetingId>` |
| member access token (`session:read`) | staff observer for an entitled meeting (re-checked on `session:subscribe`) | `session:<meetingId>` (read) |

- A token that does not resolve, or a guest/host attempting another meeting/org,
  is **disconnected** (`socket.disconnect(true)`) — the 003 default-deny pattern
  on the wire. Members join no room until `session:subscribe` names a meeting they
  are entitled to (entitlement re-checked there, DB-authoritative).
- The gateway server may be undefined in unit tests that bind the recording
  adapter; every emit is null-guarded so a stray call never throws (003 pattern).

---

## Client → server messages (control/subscription only — never mutations)

| Event | Body | Effect |
|---|---|---|
| `session:subscribe` | `{ meetingId }` | (Re-)check entitlement for this meeting and join `session:<meetingId>`; ignored if not entitled (no error leak — default-deny). |
| `session:heartbeat` | `{}` | Refresh the caller's `ParticipantMediaState.lastSeenAt` (WAITING-arrival heartbeat analogue) so the reconcile sweeper does not mark a live participant dropped (R9/FR-027). |

> Connect-confirmation/mute/camera/mode/leave are **not** socket messages — they
> are REST writes (R8). The heartbeat is the only state-touching socket message and
> it only extends liveness (it refreshes `lastSeenAt`; it cannot change
> role/mode/mute or drive a lifecycle transition), exactly like the lobby
> heartbeat. The `CONNECTING → CONNECTED` / `CONNECTED ↔ RECONNECTING` transitions
> ride `POST /session/:meetingId/connect` (see [session-room.md](./session-room.md)).

---

## Server → client events (push deltas; `SessionRealtimePort`)

All payloads are PII-minimal (display name + state only; no media content). The
gateway is the default `SessionRealtimePort` adapter; the service layer publishes
through the port after each committed REST write.

| Event | Payload | Fires when |
|---|---|---|
| `session:participant_joined` | `RosterEntryDto` | A participant became a live roster member — the `CONNECTING → CONNECTED` connect-confirm (`POST /session/:meetingId/connect`), not the bare token mint. |
| `session:participant_state` | `{ participantId, micMuted, cameraOn, qualityLevel, connectionState, audioFirst }` | A participant changed self-state (mute/camera/quality/audio-first) or reconnect-state flipped (FR-005/FR-007/FR-017). |
| `session:participant_left` | `{ participantId }` | A participant left or was reconciled to `DISCONNECTED` (FR-027). |
| `session:mode_changed` | `RoomModeDto` | The host changed the room mode (FR-021/FR-023/SC-008) — broadcast to the whole room so all converge. |
| `session:room_state` | `SessionRoomDto` (roster + mode) | A full snapshot, sent on (re)subscribe and after coarse reconciliation, so a mid-session joiner sees correct current state without inferring from missed events (FR-007/SC-002). |
| `session:roster_reconciled` | `{ removed: string[] }` | The sweeper removed phantom participants (FR-027/SC-012). |

### Port interface (`SessionRealtimePort`)

```ts
export interface SessionRealtimePort {
  participantJoined(meetingId: string, entry: RosterEntryDto): void;
  participantState(meetingId: string, delta: ParticipantStateDelta): void;
  participantLeft(meetingId: string, participantId: string): void;
  modeChanged(meetingId: string, mode: RoomModeDto): void;
  roomState(meetingId: string, room: SessionRoomDto): void;
  rosterReconciled(meetingId: string, removed: string[]): void;
}
export const SESSION_REALTIME_PORT = Symbol('SESSION_REALTIME_PORT');
```

Tests override `SESSION_REALTIME_PORT` with a recording in-memory adapter (no
socket opened), and assert the deltas were published — the exact 003 testing
approach for `LOBBY_REALTIME_PORT`.

---

## Reconciliation & consistency (FR-027/FR-030/SC-002/SC-012)

- **Server-authoritative**: clients never own mode/mute truth. The socket only
  delivers committed deltas; REST is the reconciliation source.
- **Phantom reconciliation**: the `session-reconcile.sweeper`
  (`@nestjs/schedule`) marks `CONNECTED`/`RECONNECTING` rows whose `lastSeenAt`
  exceeds the reconnect window as `DISCONNECTED`, sets `droppedAt` (+ the
  `LobbyArrival.droppedAt`), and emits `session:roster_reconciled` so rosters
  shed phantoms within a bounded time (FR-027/SC-012).
- **Mid-session join**: on `session:subscribe` the gateway sends a
  `session:room_state` snapshot so the newcomer immediately sees everyone's
  correct current mute/camera/mode (FR-007/SC-002) — not just future events.

---

## Media plane is separate

The actual audio/video does **not** traverse this gateway or the API. Clients
connect their media directly to the SFU (`serverUrl` + `mediaToken` from
[media-access.md](./media-access.md)). This gateway carries only control state.
LiveKit's own active-speaker + connection-quality signals are consumed by the
client to drive per-viewer active-speaker layout (debounced, FR-020) and the
client's reported `qualityLevel`; the authoritative roster/mode still comes from
the control plane.
