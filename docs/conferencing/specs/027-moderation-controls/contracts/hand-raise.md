# Contract — Hand-raise / request-to-speak queue (US2)

`HandRaiseController` — `@ApiTags('session')`, `@Controller('session')`. All routes `@Public()`; the session token is verified in-handler. Raise/lower/decide carry the token in the body field `sessionToken`; the queue GET carries it as `Authorization: Bearer <token>`. The `:meetingId` and `:handRaiseId` path params are uuids.

## DTOs

```jsonc
// RaiseHandDto / LowerHandDto
{ "sessionToken": "string (min 1)" }

// DecideHandRaiseDto
{ "sessionToken": "string (min 1)", "decision": "ACKNOWLEDGE | DISMISS" }

// HandRaiseDto (item)
{
  "handRaiseId": "uuid",
  "raiserParticipantId": "uuid | null",
  "state": "RAISED | ACKNOWLEDGED | LOWERED | DISMISSED",
  "raisedAt": "date-time",
  "decidedByActor": "string — 'host:<accountId>' (present only once decided)",   // optional
  "decidedAt": "date-time"                                                        // optional
}

// HandRaiseQueueDto
{ "meetingId": "uuid", "queue": [ HandRaiseDto, ... ] }   // RAISED only, FIFO (oldest first)
```

## Routes

### GET `/session/{meetingId}/hand-raises`
- **Auth:** `@Public`; token as `Authorization: Bearer`. Host/assistant only ON THE WIRE — a non-moderator receives an EMPTY queue (default-deny; never sees others' raises).
- **Behavior (FR-004):** the live `RAISED` queue for the session, `ORDER BY raisedAt asc` (FIFO).
- **Response:** `200` `HandRaiseQueueDto`.
- **Errors:** `404 NOT_FOUND` (wrong meeting/session); `403 INVALID_TOKEN`.

### POST `/session/{meetingId}/hand-raises`
- **Auth:** `@Public`; any connected participant.
- **Request:** `RaiseHandDto`.
- **Behavior (FR-004):** creates a `RAISED` `HandRaiseRequest` + the `RAISED` `HandRaiseEvent` (one transaction). One live raise per identity (partial unique index). Pushes a staff-only `handRaised` delta; audits `moderation.hand_raised`.
- **Response:** `201` `HandRaiseDto`.
- **Errors:** `409 HAND_ALREADY_RAISED` (a live raise already exists); `409 NOT_CONNECTED` (the caller is not a connected participant); `404 NOT_FOUND`; `403 INVALID_TOKEN`.

### POST `/session/{meetingId}/hand-raises/{handRaiseId}/decision`
- **Auth:** `@Public` + service default-deny (host/assistant).
- **Request:** `DecideHandRaiseDto`.
- **Behavior (FR-004):** per-row CAS `RAISED → ACKNOWLEDGED|DISMISSED` (acting on one never touches another); sets `decidedByAccountId`/`decidedAt`; appends a `HandRaiseEvent`; pushes a whole-room `handLowered` delta; audits `moderation.hand_acknowledged` / `moderation.hand_dismissed`.
- **Response:** `200` `HandRaiseDto`.
- **Errors:** `403 MODERATION_NOT_PERMITTED` (+ recorded `moderation.action_denied`); `409 HAND_NOT_RAISED` (already decided/lowered); `404 NOT_FOUND`; `403 INVALID_TOKEN`.

### POST `/session/{meetingId}/hand-raises/{handRaiseId}/lower`
- **Auth:** `@Public`; only the RAISER (the token identity must equal `raiserResolvedIdentityKey`).
- **Request:** `LowerHandDto`.
- **Behavior (FR-004):** per-row CAS `RAISED → LOWERED`; appends a `HandRaiseEvent`; pushes a whole-room `handLowered` delta; audits `moderation.hand_lowered`.
- **Response:** `200` `HandRaiseDto` (`state: "LOWERED"`).
- **Errors:** `403 MODERATION_NOT_PERMITTED` (a non-raiser tried to lower); `409 HAND_NOT_RAISED`; `404 NOT_FOUND`; `403 INVALID_TOKEN`.
