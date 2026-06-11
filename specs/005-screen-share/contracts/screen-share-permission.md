# Contract: Screen-share permission (host control + request-to-share)

Two surfaces: **host permission control** (grant/revoke a participant, set the
general policy — US2) and **request-to-share** (a non-authorized participant
requests; the host grants/denies; the requester cancels — US3, V1). Public
token-verified (`@Public()`, token in-handler — the 004 pattern). Path base
`/session`. Implemented by `screen-share-admin.controller.ts` →
`screen-share.service.ts` (permission) and `screen-share.controller.ts` →
`screen-share-request.service.ts` (request flow).

`SharePermissionMode = 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS'`.

---

## Host permission control (US2 — MVP)

### `POST /session/:meetingId/share/permission/policy` — set the general policy

Host sets who may share generally (FR-007). Recorded `screen_share.policy_changed`
(before/after). Switching to `ALL_PARTICIPANTS` is the deliberate, recorded
opt-out from default-deny (Article I).

**Body → `SetSharePolicyDto`**

```ts
{ sessionToken: string; permissionMode: SharePermissionMode }
```

**200 → `SharePolicyDto`**

```ts
{
  meetingId: string;
  permissionMode: SharePermissionMode;        // new
  previousPermissionMode: SharePermissionMode; // prior (before/after, FR-029)
  changedByActor: string;                      // host:<accountId>
  changedAt: string;                           // ISO
  correlationId: string;
}
```

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_PERMISSION_DENIED` | Caller is not the host. **Recorded** `screen_share.permission_denied`. Policy unchanged. |
| 403 | `INVALID_TOKEN` | Bad/expired token. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting. |

### `POST /session/:meetingId/share/permission/grant` — grant a participant

Host grants a specific participant standing share permission (FR-007). Upserts a
`ScreenShareGrant`; recorded `screen_share.permission_granted` (actor host, target
participant). The granted participant becomes able to start a share (subject to the
one-active-share rule).

**Body → `GrantSharePermissionDto`**

```ts
{ sessionToken: string; participantId: string } // the participant to authorize
```

**200 → `SharePermissionGrantDto`**

```ts
{
  meetingId: string;
  participantId: string;
  resolvedIdentityKey: string;
  grantedByActor: string;   // host:<accountId>
  grantedAt: string;        // ISO
  correlationId: string;
}
```

### `POST /session/:meetingId/share/permission/revoke` — revoke a participant

Host revokes a participant's standing permission (FR-007). Sets `revokedAt`;
recorded `screen_share.permission_revoked`. If that participant has a **clearly-
revoked in-progress share**, it is stopped (`endReason: permission_revoked`,
`share_stopped` push).

**Body → `RevokeSharePermissionDto`** — same shape as grant
(`{ sessionToken, participantId }`).

**200 → `SharePermissionGrantDto`** (with `revokedAt` instead of `grantedAt`).

| Status | Code | When (grant & revoke) |
|---|---|---|
| 403 | `SHARE_PERMISSION_DENIED` | Caller is not the host. **Recorded**. |
| 403 | `INVALID_TOKEN` | Bad/expired token. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting / participant not in this room. |
| 409 | `INVALID_SHARE_STATE` | Revoke targets a participant with no active grant (no-op semantics may also 200; 409 only when explicitly inconsistent). |

---

## Request-to-share (US3 — V1)

### `POST /session/:meetingId/share/request` — request to share

A participant **not currently authorized** requests permission (FR-010). Creates a
`ScreenShareEvent` (`REQUESTED`, `requestState: PENDING`); recorded
`screen_share.requested`; the host is notified via the `share_request` push. A
participant who **already** has permission gets `409 ALREADY_PERMITTED` (FR-013 —
they do not need to request).

**Body → `RequestShareDto`** `{ sessionToken: string }`

**201 → `ShareRequestDto`**

```ts
{
  shareEventId: string;       // the pending request id (used to grant/deny/cancel)
  requesterParticipantId: string;
  requestState: 'PENDING';
  requestedAt: string;        // ISO
}
```

| Status | Code | When |
|---|---|---|
| 409 | `ALREADY_PERMITTED` | Caller already holds share permission (FR-013). |
| 409 | `SHARE_REQUEST_PENDING` | Caller already has a pending request (no duplicate). |
| 403 | `INVALID_TOKEN` | Bad/expired token. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting. |

### `POST /session/:meetingId/share/request/:shareEventId/decision` — host grants or denies

Host acts on **one** pending request individually (FR-011). On grant: the request
row → `GRANTED`, a `ScreenShareGrant` is upserted (so the participant may start),
recorded `screen_share.request_granted`; the requester is told via `share_state`.
On deny: → `DENIED`, recorded `screen_share.request_denied`. Acting on one request
does not touch others (FR-011).

**Body → `DecideShareRequestDto`**

```ts
{ sessionToken: string; decision: 'GRANT' | 'DENY' }
```

**200 → `ShareRequestDto`** (with `requestState: 'GRANTED' | 'DENIED'`,
`decidedByActor`, `decidedAt`).

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_PERMISSION_DENIED` | Caller is not the host. **Recorded**. |
| 409 | `SHARE_REQUEST_NOT_PENDING` | The request was already decided or cancelled (invalid transition, FR-025). No change. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting / unknown request. |

### `POST /session/:meetingId/share/request/:shareEventId/cancel` — requester cancels

The **requester** withdraws their own pending request before the host acts
(FR-012). Request row → `CANCELLED`; recorded `screen_share.request_cancelled`. A
cancel does not grant sharing. Only the requester (token identity) may cancel their
own request; anyone else → `403`.

**Body → `CancelShareRequestDto`** `{ sessionToken: string }`

**200 → `ShareRequestDto`** (`requestState: 'CANCELLED'`).

| Status | Code | When |
|---|---|---|
| 403 | `SHARE_PERMISSION_DENIED` | Caller is not the requester of this request. |
| 409 | `SHARE_REQUEST_NOT_PENDING` | Already decided/cancelled. No change. |
| 404 | `NOT_FOUND` | Foreign org / wrong meeting / unknown request. |

---

## Authorization summary (default-deny, Article VI)

| Action | Who | Default-deny denial |
|---|---|---|
| set policy / grant / revoke / decide request | host only | non-host → `403 SHARE_PERMISSION_DENIED` (recorded) |
| start share | host always; else per `permissionMode` + active grant | unauthorized → `403 SHARE_NOT_PERMITTED` (recorded) |
| stop share | presenter (own) or host (any) | non-host stopping another → `403 SHARE_NOT_PERMITTED` (recorded) |
| spotlight | host only | non-host → `403 SHARE_SPOTLIGHT_DENIED` (recorded) |
| request to share | any not-currently-authorized participant | already permitted → `409 ALREADY_PERMITTED` |
| cancel request | the requester only | other → `403 SHARE_PERMISSION_DENIED` |

> "Host" is resolved exactly as 004's `MediaModeService` does: a `meeting_host`
> token for this meeting is the host; a `guest_session` token is a non-host
> participant (denied + recorded on host-only actions). Co-host resolution
> (assistant with a live grant) flows through the same host-check seam without a
> contract change when 003/014 delegation surfaces it.
