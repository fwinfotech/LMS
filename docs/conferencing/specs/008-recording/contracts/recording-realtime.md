# Contract: Recording real-time (`/session` socket.io) — feature 008

socket.io is outside the OpenAPI HTTP contract by nature; this doc is the contract for
the **one** new push event (the 003–007 convention). Recording **reuses 004's `/session`
gateway** via the exported `SessionRealtimePort` (imported from `MediaModule`) — there is
**no new gateway and no new client subscription**. The channel is **push-only**: it
carries no mutations (every authoritative write is a REST endpoint that commits and then
re-emits the committed delta — the 004/005/006/007 rule).

When `SESSION_REALTIME_ENABLED=false` (tests, REST-poll deployments) the gateway is not
mounted and the port resolves to a no-op; clients reconcile the indicator via
`GET /session/:meetingId/recording` (the REST truth). Tests bind a recording
`SessionRealtimePort` adapter to assert the emitted delta without opening a socket.

---

## Added to `SessionRealtimePort` (one method)

```ts
/** The recording indicator changed (started/stopped/resolved) → the WHOLE room.
 *  Broadcast on start, on stop, on a server-authoritative resolve (disconnect/
 *  session-end/egress-failure), and as part of the full room snapshot on
 *  (re)subscribe so a LATE JOINER immediately reflects current state (FR-002/FR-003). */
recordingState(meetingId: string, delta: RecordingStateDelta): void;
```

The gateway implementation emits it to the meeting room (`media.gateway.ts`); the no-op
adapter (`session-realtime.noop.ts`) implements it as a no-op; the recording test adapter
records it.

---

## Event: `recording_state` (server → all participants in the room)

Emitted whenever the room's recording state changes, and included in the full room
snapshot. The indicator is **never suppressed while recording is active** (no silent
capture — FR-002). The payload is the room-level truth (matches `RecordingStateDto` from
the REST read), carrying **no media, no content, no token**.

```jsonc
// socket event name: "recording_state"
{
  "meetingId": "uuid",
  "recordingActive": true,            // current state — drives the always-visible indicator
  "activeRecordingId": "uuid|null",   // the ACTIVE Recording id, or null when not recording
  "consentNoticeKey": "string|null",  // niche-aware consent-notice i18n key (011 seam), when recording
  "at": "ISO-8601"                    // server timestamp of the change
}
```

```ts
// RecordingStateDelta (apps/api/src/media/dto/session-events.dto.ts — extended additively,
// the same file 005/006/007 added their deltas to).
interface RecordingStateDelta {
  meetingId: string;
  recordingActive: boolean;
  activeRecordingId: string | null;
  consentNoticeKey: string | null;
  at: string;
}
```

---

## Client handling (web/admin)

- `apps/web/src/hooks/use-session-socket.ts` (EXTEND) handles `recording_state` → updates
  the indicator state and invalidates the `recording-state` TanStack Query cache so the
  always-visible **recording indicator** (`recording-indicator.tsx`) flips for **all**
  participants. On (re)subscribe the full snapshot carries `recordingActive`, so a
  participant who joins mid-recording immediately shows the indicator (FR-003).
- The indicator uses a **non-color cue** (a recording-dot icon + the localized text
  "Recording", not color alone) and an `aria-live="polite"` region so the start/stop is
  **announced to assistive technology** (FR-028/SC-014). All strings are
  `session.recording.*` i18n keys (en + hi).
- No client ever owns recording truth: the socket is a push hint; the REST
  `GET /session/:meetingId/recording` is authoritative and is used to reconcile.

---

## Why push-only (Article X/XIII)

The recording lifecycle (start/stop/resolve) is decided **server-side** at the control
plane; the socket only **broadcasts the committed indicator state**. A client cannot
start/stop recording over the socket (no mutation events) — those are the authorized,
audited REST endpoints. This keeps "is the room being recorded?" server-authoritative and
convergent for every participant, and keeps the recorded media + access entirely off the
real-time channel.
