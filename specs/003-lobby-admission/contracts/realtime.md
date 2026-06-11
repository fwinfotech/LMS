# Contract: Real-time lobby channel (socket.io `/lobby`)

Conventions & codes: [README.md](./README.md). Design: research R1/R2; spec FR-002, FR-019, FR-021,
FR-033; SC-002. **Not part of the OpenAPI contract** — this channel is **push-only** (it carries no
mutations). All authoritative reads/writes are the REST endpoints in the other contract files; the
gateway re-emits deltas after a committed mutation so clients update without polling. If the socket is
unavailable, the REST poll (`GET …/lobby/arrivals`, `GET /lobby/arrivals/me`) is the fallback (R2).

## Namespace & transport

- Namespace: `/lobby` (socket.io v4 via `@nestjs/platform-socket.io`).
- A `LobbyRealtimePort` abstracts "publish delta to room X"; the default adapter is this gateway, and
  tests bind a recording in-memory adapter (R2) — no live socket in the test suite.

## Handshake authentication (R2)

The client connects with `auth: { token }`. The gateway verifies the token via the existing
`TokenService` and resolves the principal exactly as the HTTP guards do (DB-authoritative), then joins
rooms by entitlement:

| Token class | Source | May join |
|---|---|---|
| `access` | feature-001 member session | `lobby:{meetingId}` (staff queue room) **iff** the resolved membership holds `lobby:read` for that meeting (assistants also need a live grant — re-checked) |
| `meeting_host` | feature-002 `/join/host` | `lobby:{meetingId}` (host of that meeting only) |
| `guest_session` | feature-002 `/join/participant` | `arrival:{arrivalId}` for **their own** arrival only — never the staff room (FR-024 boundary on the wire) |

A token that fails verification, or a guest attempting to join a staff room, is **disconnected**
immediately (default-deny, Article VI). Revocation is effective because entitlement is re-checked from
the DB on join (and the next mutation broadcast reflects a revoked grant).

## Server → client events

| Event | Room | Payload | Spec |
|---|---|---|---|
| `lobby:arrival_waiting` | `lobby:{meetingId}` | `ArrivalViewDto` (role-projected per subscriber, R11) | new arrival appears in the host/assistant queue + the "someone waiting" in-app signal (FR-019/FR-021) |
| `lobby:arrival_decided` | `lobby:{meetingId}` | `{ arrivalId, state, decision }` | admit/deny/auto-admit/re-admit/override removes/updates the row (FR-033) |
| `lobby:arrival_left` | `lobby:{meetingId}` | `{ arrivalId }` | abandon/idle-sweep removes the row (FR-005) |
| `lobby:room_changed` | `lobby:{meetingId}` | `RoomStateDto` | lock/unlock/host-present (FR-033) |
| `lobby:flag_added` | `lobby:{meetingId}` | `ArrivalFlagDto` | assistant/host annotation surfaced (US4-AS5) |
| `arrival:state` | `arrival:{arrivalId}` | `ArrivalSelfDto` | the waiting person's own status flips (waiting → admitted/denied) without reload (FR-002/SC-002) |

## Client → server events

| Event | Payload | Effect |
|---|---|---|
| `lobby:subscribe` | `{ meetingId }` | join the entitled room(s) for `meetingId` (re-checks entitlement) |
| `lobby:heartbeat` | `{}` | refresh `lastSeenAt` for a waiting arrival so the idle sweep (R12) does not mark it `LEFT` |

No admit/deny/lock event exists on the socket — those are REST mutations (R1). The client performs the
mutation over HTTP, the server commits + audits, then broadcasts the delta here.

## Consistency guarantee (FR-033, SC-002)

Because every mutation commits over REST **before** its delta is broadcast, and clients
invalidate-and-refetch on each delta (R14), no two entitled viewers see contradictory states for the
same arrival, and a waiting person's status reflects a host decision within a few seconds (SC-002).
The socket is a hint; the REST read is the reconciliation.
