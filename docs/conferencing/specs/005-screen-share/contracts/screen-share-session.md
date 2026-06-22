# Contract: Screen-share session (start/stop, spotlight, state read)

Public token-verified surface (`@Public()`, `guest_session` / `meeting_host`
verified in-handler — the 004 pattern). Path base `/session` (extends 004).
Implemented by `screen-share.controller.ts` → `screen-share.service.ts` (start/stop,
one-active-share/takeover) and `screen-share-spotlight.service.ts` (spotlight).

All shapes below are class-validator DTOs with explicit `@ApiProperty({ type })`
(repo gotcha: tsx/esbuild emit no decorator metadata). Wire enums mirror the
Prisma enums and live in `dto/screen-share.dto.ts`.

```ts
// Wire enums (mirror the Prisma enums)
type ShareContentType   = 'SCREEN' | 'WINDOW' | 'TAB';
type SharePermissionMode = 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS';
```

---

## `GET /session/:meetingId/share` — read the authoritative share state

The participant's authoritative view of the room's share context (FR-024). Polled
(TanStack Query) and refreshed by the `share_state` push event. Returns the
current permission mode, the active share (if any) with its presenter + content
type, the spotlight target, and — **for the host only** — the pending requests +
the caller's own share capability.

- **Auth**: `Authorization: Bearer <sessionToken>` (matches `GET /session/:meetingId/room`).
- **403** `INVALID_TOKEN`; **404** `NOT_FOUND` (foreign org / wrong meeting).

**200 → `ShareStateDto`**

```ts
{
  meetingId: string;
  mediaSessionId: string | null;          // null before the room exists
  permissionMode: SharePermissionMode;     // current who-may-share policy
  maxConcurrentShares: number;             // 1 at MVP (FR-016)
  canShare: boolean;                        // does the CALLER currently have permission to start? (default-deny)
  activeShare: {
    shareEventId: string;
    presenterParticipantId: string;
    presenterDisplayName: string;
    contentType: ShareContentType;
    startedAt: string;                      // ISO
  } | null;                                 // null = no active share
  spotlightParticipantId: string | null;    // room-level spotlight target (FR-017)
  recordingActive: boolean;                  // 008 seam (read via ShareRecordingPort); false here
  pendingRequests: Array<{                    // HOST sees pending requests; empty for non-host (FR-010)
    shareEventId: string;
    requesterParticipantId: string;
    requesterDisplayName: string;
    requestedAt: string;                     // ISO
  }>;
}
```

> `canShare` is computed server-side (host always true; else per `permissionMode`
> + an active `ScreenShareGrant`) so the client can show/hide the share affordance
> — **the client never authorizes**; the server re-checks on start (FR-006).
> `pendingRequests` is empty unless the caller resolves to the host (default-deny
> on the host-only view).

---

## `POST /session/:meetingId/share/start` — start a share

Authorized start → mints/augments the media credential with the **screen-share
publish capability** (research C7) and records the start; the client then publishes
the `getDisplayMedia` track. Enforces the **one-active-share** rule with takeover
(FR-014/FR-015). (US1, US6)

**Body → `StartShareDto`**

```ts
{
  sessionToken: string;       // guest_session | meeting_host
  contentType: ShareContentType; // chosen source kind (from getDisplayMedia displaySurface)
}
```

**201 → `StartShareResponseDto`**

```ts
{
  shareEventId: string;
  presenterParticipantId: string;
  contentType: ShareContentType;
  startedAt: string;          // ISO
  mediaToken: string;          // re-minted credential WITH screen-share publish (redacted in logs)
  serverUrl: string | null;    // in-region SFU URL; null in dev/test
  replacedShareEventId: string | null; // set when this start took over a prior share (FR-014)
}
```

**Errors**

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_NOT_PERMITTED` | Caller is not authorized to share (default-deny). **Recorded** `screen_share.start_denied`. No track grant issued. |
| 403 | `INVALID_TOKEN` | Bad/expired session token. |
| 409 | `ANOTHER_PARTICIPANT_SHARING` | A non-host start while another is sharing **and** the takeover policy is `refuse`. **Recorded**. Prior share unchanged. |
| 409 | `MEDIA_SESSION_NOT_ACTIVE` | The room/session is not live (e.g. meeting ended) — share is meaningless. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting. |

> A **host** start while another is sharing always succeeds and **takes over**
> (the prior is ended `taken_over`, `replacedShareEventId` set, both recorded).
> Device/platform conditions (capture permission denied, picker cancelled) are
> **client-side** — they never reach this endpoint and are not authorization
> denials (Edge Cases); the client simply does not call start.

---

## `POST /session/:meetingId/share/stop` — stop a share

The presenter stops their own share, **or** the host stops any in-progress share
(host override always wins, FR-003/FR-008). Idempotent (already stopped → 204).
(US1, US2)

**Body → `StopShareDto`**

```ts
{
  sessionToken: string;            // presenter (own) OR host (any)
  shareEventId?: string;           // optional: the host targets a specific active share; omitted = the caller's own / the single active share
}
```

- **204 No Content** on success (and on idempotent no-op when nothing is active).
- A **presenter** may stop only their own active share; a **host** may stop any.
  A non-host attempting to stop another's share → `403 SHARE_NOT_PERMITTED`
  (recorded). The stop is recorded `screen_share.stopped` (endReason
  `presenter_stopped` | `host_stopped`); the spotlight resolves sensibly if the
  stopped presenter was spotlighted (FR-020); a `share_stopped` push fires.

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_NOT_PERMITTED` | Non-host trying to stop another participant's share. **Recorded**. |
| 403 | `INVALID_TOKEN` | Bad/expired token. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting. |

---

## `POST /session/:meetingId/share/spotlight` — set the presenter spotlight (host-only)

Host-authoritative room-level spotlight; mirrors `POST /session/:meetingId/mode`
exactly (guarded LWW, audited, broadcast). A non-host attempt → `403` + recorded
`screen_share.spotlight_denied` (default-deny, FR-019). (US4)

**Body → `SetSpotlightDto`**

```ts
{
  sessionToken: string;                 // must resolve to the host
  spotlightParticipantId: string | null; // the participant to spotlight; null = clear spotlight
}
```

**200 → `SpotlightDto`**

```ts
{
  meetingId: string;
  spotlightParticipantId: string | null; // new target (null = cleared)
  previousParticipantId: string | null;   // prior target (FR-019 before/after)
  changedByActor: string;                  // host:<accountId>
  changedAt: string;                       // ISO
  correlationId: string;
}
```

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_SPOTLIGHT_DENIED` | Caller is not the host (default-deny). **Recorded** `screen_share.spotlight_denied`. Spotlight unchanged. |
| 403 | `INVALID_TOKEN` | Bad/expired token. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting, or the target participant is not in this room. |

> Per-viewer **pinning** has **no endpoint** — it is a client-only personal-view
> control (FR-021/FR-030) handled in `use-livekit-room`/the room component, and it
> is not audited. A personal pin takes precedence over this room spotlight for that
> viewer only (FR-022), client-side.
