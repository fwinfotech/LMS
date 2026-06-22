# Contract: `/session` real-time — screen-share events (push-only)

This feature **adds four push events to the existing 004 `/session` socket.io
gateway** (`apps/api/src/media/media.gateway.ts`); it does **not** add a new
namespace or new client→server messages. The gateway stays **push-only**: every
authoritative write is a REST endpoint (see
[screen-share-session.md](./screen-share-session.md) /
[screen-share-permission.md](./screen-share-permission.md)) that commits and then
re-emits the committed delta; clients treat REST as truth and use the socket as a
hint (reconcile by cache-invalidation — the `use-session-socket.ts` pattern).
Mounted only when `SESSION_REALTIME_ENABLED=true`; when off, REST polling of
`GET /session/:meetingId/share` is the fallback.

socket.io is outside the OpenAPI HTTP contract by nature; **this document is the
contract** for the share events (Article XI is satisfied for the HTTP surface by
OpenAPI; the realtime surface is specified here, as 003/004 did).

---

## Handshake, authorization, rooms — unchanged from 004

The handshake/auth/room-join logic is **exactly** feature 004's (`media.gateway.ts`
`handleConnection` / `session:subscribe`): the principal is resolved DB-/token-
authoritatively; a `meeting_host` / `guest_session` / member-`session:read` token
joins `session:<meetingId>` (host/staff also `session:<meetingId>:staff`); an
unresolved/unentitled socket is disconnected (default-deny). No new client→server
message is added — the existing `session:subscribe` / `session:heartbeat` cover
share too (share state arrives via `GET /session/:meetingId/share` on subscribe).

---

## Server → client events (the four added for share)

All payloads are PII-minimal (display name + state only; never shared content).
The gateway is the default `SessionRealtimePort` adapter; the share services
publish through the port after each committed REST write. **The host-only payload
fields (pending requests) are emitted only to the staff room** so a participant
never receives another's request data (default-deny on the wire).

| Event | Room | Payload | Fires when |
|---|---|---|---|
| `session:share_state` | `session:<meetingId>` | `ShareStateDelta` (permission mode, active share, spotlight; **no** pending requests) | Permission policy changed, a grant/revoke changed who-may-share, or a full share-state snapshot is needed (e.g. after reconciliation). All participants converge (FR-024/SC-009). |
| `session:share_started` | `session:<meetingId>` | `{ shareEventId, presenterParticipantId, presenterDisplayName, contentType, startedAt, replacedShareEventId }` | A share started (or took over a prior — `replacedShareEventId` set). The room shows the new active share (FR-001/FR-014). |
| `session:share_stopped` | `session:<meetingId>` | `{ shareEventId, endReason }` | A share ended (presenter/host stop, takeover, disconnect, source unavailable). The room returns to its prior view; a viewer's pin on this content clears client-side (FR-003/FR-020/FR-023). |
| `session:share_request` | `session:<meetingId>:staff` | `{ shareEventId, requesterParticipantId, requesterDisplayName, requestedAt, requestState }` | A request-to-share was created, decided, or cancelled — **host/staff only** (FR-010). The participant learns their own outcome via `session:share_state` / their REST poll, not this staff event. |

> Spotlight changes ride `session:share_state` (the spotlight target is a field of
> `ShareStateDelta`) — no separate event, consistent with how 004 carries the room
> mode in its snapshot. Per-viewer **pin** produces **no** event (client-only).

### Payload shapes

```ts
interface ShareStateDelta {
  readonly meetingId: string;
  readonly permissionMode: 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS';
  readonly activeShare: {
    readonly shareEventId: string;
    readonly presenterParticipantId: string;
    readonly contentType: 'SCREEN' | 'WINDOW' | 'TAB';
  } | null;
  readonly spotlightParticipantId: string | null;
}

// `session:share_started` — broadcast to session:<meetingId>
interface ShareStartedPayload {
  readonly shareEventId: string;
  readonly presenterParticipantId: string;
  readonly presenterDisplayName: string;
  readonly contentType: 'SCREEN' | 'WINDOW' | 'TAB';
  readonly startedAt: string;                 // ISO
  readonly replacedShareEventId: string | null; // set when this start took over a prior share
}

// `session:share_request` — emitted to session:<meetingId>:staff ONLY (host/staff)
interface ShareRequestPayload {
  readonly shareEventId: string;
  readonly requesterParticipantId: string;
  readonly requesterDisplayName: string;
  readonly requestedAt: string;               // ISO
  readonly requestState: 'PENDING' | 'GRANTED' | 'DENIED' | 'CANCELLED';
}
```

### Port interface additions (`SessionRealtimePort`)

The four methods are **added to the existing** `SessionRealtimePort`
(`session-realtime.port.ts`); the no-op adapter (`session-realtime.noop.ts`) and
the gateway implement them; tests bind a recording adapter and assert the deltas
(the 004 approach — no socket opened).

```ts
export interface SessionRealtimePort {
  // ...existing 004 methods (participantJoined/State/Left, modeChanged, roomState, rosterReconciled)...

  /** Share permission/spotlight/active-share snapshot changed (broadcast). */
  shareState(meetingId: string, delta: ShareStateDelta): void;
  /** A share started or took over (broadcast). */
  shareStarted(meetingId: string, payload: ShareStartedPayload): void;
  /** A share ended (broadcast). */
  shareStopped(meetingId: string, payload: { shareEventId: string; endReason: string }): void;
  /** A request-to-share was created/decided/cancelled (STAFF room only). */
  shareRequest(meetingId: string, payload: ShareRequestPayload): void;
}
```

---

## Consistency & reconciliation (FR-024/SC-009)

- **Server-authoritative**: clients never own share-permission / active-share /
  spotlight truth. The socket delivers committed deltas; REST
  (`GET /session/:meetingId/share`) is the reconciliation source.
- **One active share**: the active share in `session:share_state` /
  `session:share_started` is the single winner the control plane committed (the
  guarded-CAS result) — two clients can never converge on two simultaneous active
  shares (FR-015/SC-005).
- **Mid-session join**: on `session:subscribe` the client refetches
  `GET /session/:meetingId/share`, so a newcomer immediately sees the current
  permission mode, active share, and spotlight — not just future events.
- **Phantom-share**: when the reconcile sweeper ends a dropped presenter's share,
  it emits `session:share_stopped` (and `session:roster_reconciled` from 004) so
  rosters and the active-share view shed the phantom within a bounded time
  (FR-026/SC-011).
- **Null-guarded emit**: the gateway `server` is undefined in unit tests that bind
  the recording adapter; every emit is null-guarded so a stray call never throws
  (the 004 pattern).

---

## Media plane is separate

The actual screen-share frames do **not** traverse this gateway or the API. The
presenter's client captures with `getDisplayMedia()` and publishes the screen-share
track to the SFU using the `serverUrl` + the **augmented** `mediaToken` returned by
`POST /session/:meetingId/share/start` (the credential that carries the screen-
share publish capability — research C7). Viewers subscribe to that track via the
SFU. This gateway carries only the share **control** state.
