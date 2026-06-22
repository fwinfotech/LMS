# Contract: Media access (admission-gated, role-scoped credential)

The security spine of the room (US6, FR-024/FR-025/FR-026, SC-009). A media
credential is minted **only** for a person whose `LobbyArrival` is `ADMITTED`
(the 003 `mediaHandoff` precondition), is **short-lived**, and is **role-scoped**
(observer = receive-only). No live SFU is contacted to mint — the
`MediaServerPort` default adapter computes the token locally via
`livekit-server-sdk` (R1/R7).

---

## POST `/session/media-token`

Mint (or re-mint) a short-lived, role-scoped media credential for the caller's
admitted arrival, and create/refresh the caller's `ParticipantMediaState`
(→ `CONNECTING`). Idempotent for a still-admitted caller (safe to retry / renew).

**Auth**: `@Public()`; the body's `sessionToken` is verified in-handler exactly
as the lobby does — a `guest_session` token (participant) or a `meeting_host`
session token (host). No member auth required (the in-session host holds a host
link token, not necessarily a member access token — R5/R6).

### Request body — `MediaTokenRequestDto`

| Field | Type | Required | Notes |
|---|---|---|---|
| `sessionToken` | string (JWT) | yes | `guest_session` or `meeting_host` token from the 002/003 join flow. |
| `deviceLabel` | string (≤120) | no | Optional human-readable device/client label for the roster; never PII-required. |

### Response `201 Created` — `MediaTokenResponseDto`

| Field | Type | Notes |
|---|---|---|
| `mediaToken` | string (JWT) | The short-lived LiveKit access token. Role-scoped grant baked in. **Redacted from logs.** |
| `roomName` | string | The SFU room name to connect to (org-namespaced). |
| `serverUrl` | string \| null | The in-region SFU URL to connect to; `null` in dev/test (no live server) — the client treats `null` as "media plane unavailable in this environment" and renders accordingly. |
| `participantRole` | enum `HOST\|PARTICIPANT\|OBSERVER` | The credential's scope (FR-024). |
| `capabilities` | object | `{ canPublish: boolean, canSubscribe: boolean, canPublishData: boolean }` — mirrors the grant; observer = `{false,true,false}` (US6-AS3). |
| `expiresAt` | string (date-time) | Credential expiry (FR-025). |
| `mediaSessionId` | string (uuid) | The session the caller is joining. |
| `mode` | enum `MediaRoomMode` | Current active room mode (so the client renders the right arrangement immediately). |

**Side effects**: creates/updates `ParticipantMediaState`
(`connectionState=CONNECTING`, identity + role + `credentialIssuedAt/ExpiresAt`),
lazily creates `MediaSession` (seeding `mode` from `Meeting.layoutMode`), and
records audit `media.credential_issued` (actor=participant/guest, target=room,
correlation id). Emits no socket mutation; the gateway re-emits a roster delta.

### Errors (see [errors.md](./errors.md))

| Status | Code | When |
|---|---|---|
| 403 | `INVALID_TOKEN` | Session token missing/invalid/expired/wrong purpose. |
| 403 | `NOT_ADMITTED` | No `ADMITTED` `LobbyArrival` for this identity+meeting (default-deny). Recorded `media.access_refused` (reason `not_admitted`). |
| 409 | `MEETING_ENDED` / `MEETING_CANCELLED` | Meeting/occurrence is terminal (window owned by 002). Recorded `media.access_refused`. |
| 409 | `MEDIA_CAPACITY_REACHED` | A configured cap (015/002 seam) would be exceeded by this join. Recorded `media.access_refused` (reason `capacity`). |
| 403 | `ROOM_LOCKED` | The room was locked during an outage and re-entry is refused (delegates to 003's rule on rejoin). |

---

## POST `/session/media-token/renew`

Transparent renewal for a still-entitled, still-connected participant (FR-025):
re-verify admission + connection, re-mint with a fresh short TTL. Same response
shape as the mint. Returns `403 NOT_ADMITTED` / `409 INVALID_MEDIA_STATE` if the
participant is no longer admitted/connected. Renewal is **not** audited as a new
credential issuance unless the role scope changes (avoids log bloat — C8); the
issuance audit is on the first mint.

> Renewal exists so a long session does not require a full rejoin when the short
> token expires; it never grants access beyond the live entitlement.

---

## Role → grant mapping (FR-024 / R7)

| Resolved role | `participantRole` | LiveKit grant |
|---|---|---|
| Host link / HOST membership | `HOST` | `roomJoin`, `canSubscribe`, `canPublish`, `canPublishData` |
| Participant link / guest | `PARTICIPANT` | `roomJoin`, `canSubscribe`, `canPublish`, `canPublishData` |
| Admitted in observation capacity (assistant/trainee observer) | `OBSERVER` | `roomJoin`, `canSubscribe`; `canPublish=false`, `canPublishData=false` |

The grant is scoped to exactly one `roomName` (org-namespaced) and bound to the
participant identity, so a credential cannot be used to reach another room/org or
by another party (FR-025/SC-009). Observation-capacity resolution: tonight an
observer is identified by the admitted arrival's role/flag from 003 (assistant
role admitted to watch); when richer observation admission lands it flows through
the same `participantRole` mapping without contract change.
