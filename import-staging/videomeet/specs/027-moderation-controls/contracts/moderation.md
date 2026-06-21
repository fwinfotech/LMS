# Contract — Force-mute / unmute / eject (US1)

`ModerationController` — `@ApiTags('session')`, `@Controller('session')`. All routes `@Public()`; the host/assistant session token is verified in-handler and carried in the body field `sessionToken`. Default-deny: only a host token OR an ACTIVE `ASSISTANT` membership may act (FR-001). Each route `@HttpCode(200)`. The `:meetingId` path param is a uuid.

## Shared request DTOs

`ForceMuteDto` (also used by unmute) and `EjectParticipantDto` are identical in shape:

```jsonc
{
  "sessionToken": "string (min 1) — host/assistant guest_session or meeting_host JWT",
  "participantId": "string uuid — the ParticipantMediaState to act on"
}
```

## Response DTO — `ModerationActionResultDto` (all three routes)

```jsonc
{
  "participantId": "uuid",
  "connectionState": "string — the connection state after the action (e.g. CONNECTED | DISCONNECTED)",
  "micMuted": true,
  "forceMuted": true,   // true while a host force-mute is in effect (forceMutedAt != null)
  "ejected": false      // true once ejected (ejectedAt != null)
}
```

## Routes

### POST `/session/{meetingId}/moderation/force-mute`
- **Auth:** `@Public` + service default-deny (host/assistant).
- **Request:** `ForceMuteDto`.
- **Behavior (FR-002):** sets `micMuted=true` AND `forceMutedAt`/`forceMutedByAccountId` (the marker is SEPARATE from self-control). Idempotent. Best-effort SFU `forceMute` via `MODERATION_MEDIA_PORT`; pushes a `participantState` delta; audits `moderation.force_muted`.
- **Response:** `200` `ModerationActionResultDto` (`forceMuted: true`).
- **Errors:** `403 MODERATION_NOT_PERMITTED` (+ recorded `moderation.action_denied`); `404 NOT_FOUND` (foreign/unknown participant or session); `403 INVALID_TOKEN`.

### POST `/session/{meetingId}/moderation/unmute`
- **Auth:** `@Public` + service default-deny (host/assistant).
- **Request:** `ForceMuteDto`.
- **Behavior (FR-002):** clears `forceMutedAt`/`forceMutedByAccountId` (restores self-control; the mic stays muted as a courtesy). Idempotent. Pushes a `participantState` delta; audits `moderation.unmuted`.
- **Response:** `200` `ModerationActionResultDto` (`forceMuted: false`).
- **Errors:** `403 MODERATION_NOT_PERMITTED`; `404 NOT_FOUND`; `403 INVALID_TOKEN`.

### POST `/session/{meetingId}/moderation/eject`
- **Auth:** `@Public` + service default-deny (host/assistant).
- **Request:** `EjectParticipantDto`.
- **Behavior (FR-003):** in one transaction sets `connectionState='DISCONNECTED'` (+ `ejectedAt`/`ejectedByAccountId`/`leftAt`/`droppedAt`) AND flips the owning `LobbyArrival` (guarded `state='ADMITTED'`) to `EJECTED`. Idempotent. Best-effort SFU `forceDisconnect`; pushes a `participantLeft` delta; audits `moderation.ejected`.
- **Response:** `200` `ModerationActionResultDto` (`ejected: true`, `connectionState: "DISCONNECTED"`).
- **Errors:** `403 MODERATION_NOT_PERMITTED`; `404 NOT_FOUND`; `403 INVALID_TOKEN`.

## Related guard on the 004 self-update surface

A force-mute makes the participant's mic STICKY: the 004 self-update route (`MediaService.updateSelf`) refuses `micMuted:false` while `forceMutedAt !== null` → **409 `FORCE_MUTED`**. An ejected identity re-arriving a LOCKED room is refused **409 `ROOM_LOCKED`** on the 003 lobby arrival route. Both are owned by their respective features but are the load-bearing consequences of 027's markers.
