# Contract: Guest identity & join authorizations

Conventions: [README.md](./README.md). Design: research R3. This feature owns guest
*identity and attribution*; meeting links/lobby UX belong to features 002/003, which will
call the issuance endpoint below with a real meeting id instead of a placeholder
`meetingRef`. Guests provide a display name only — never email/phone/credentials (FR-039,
Article III).

---

## POST /orgs/:orgId/guest-authorizations

Permission: `guest_authorization:create` (Owner, Admin, Host — Hosts create them for their
own meetings; with `meetingRef` opaque at 001, Host-level access is the matrix's "own
meetings" slot and 002 adds ownership checks).

**Request** `{ "meetingRef": "placeholder-meeting-1", "expiresAt": "2026-06-12T10:00:00Z" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "authorization": { "id", "meetingRef", "expiresAt", "createdAt" }, "joinToken": "<signed JWT>" }` | `joinToken` claims: `purpose: 'guest_join'`, `jti` = authorization id, `org`, `meetingRef`, `exp` |
| 400 | `VALIDATION_FAILED` | expiresAt in the past / missing meetingRef |
| 403 | `PERMISSION_DENIED` | Participant/Auditor/Assistant |

**Audit**: `guest.authorization_created`.

## DELETE /orgs/:orgId/guest-authorizations/:id

Permission: `guest_authorization:revoke` (Owner, Admin, Host). E.g. meeting cancelled (US3-AS4).

**204**; 404 unknown/foreign id; 409 `GUEST_AUTHORIZATION_REVOKED` if already revoked (explicit state conflict — Article XII).
**Audit**: `guest.authorization_revoked`.

## GET /orgs/:orgId/guest-identities

Permission: `guest_identity:read` (Owner, Admin, Auditor; Hosts see guests of their own
`meetingRef`s). Query: `?meetingRef=&limit=&cursor=`.

**200** `{ "items": [ { "id", "displayName", "meetingRef", "joinAuthorizationId", "createdAt", "lastSeenAt", "kind": "guest" } ], "nextCursor": string|null }`

`kind: "guest"` is present on every guest-bearing payload so UIs can visually distinguish
guests from members everywhere (FR-038).

---

## POST /guest/identify — Public

Exchange a join token + claimed display name for a guest identity and a guest session token
(FR-034/FR-035). Validation re-checks the DB row, not just the JWT (FR-037).

**Request** `{ "joinToken": "<signed JWT>", "displayName": "Asha" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "guest": { "id", "displayName", "meetingRef", "organizationId", "kind": "guest" }, "guestToken": "<JWT purpose:'guest_session', bound to guestIdentityId, exp = authorization expiry>" }` | identity created; attribution anchor for all subsequent logs |
| 400 | `VALIDATION_FAILED` | displayName empty/over 80 chars |
| 403 | `GUEST_AUTHORIZATION_EXPIRED` | past `expiresAt` — clear explanation, **no identity created** |
| 403 | `GUEST_AUTHORIZATION_REVOKED` | revoked (meeting cancelled) |
| 403 | `INVALID_TOKEN` | bad signature / wrong purpose |

**Audit**: `guest.identified` on success; `guest.entry_refused` on 403 (FR-037 attempt recording).

## POST /guest/resume — Public

Reconnect within the same meeting + valid authorization window resolves to the **same**
identity — no duplicates (FR-036, US3-AS3).

**Request** `{ "guestToken": "<JWT>" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "guest": { ...same identity }, "guestToken": "<re-issued>" }` | authorization still valid; `lastSeenAt` updated |
| 403 | `GUEST_AUTHORIZATION_EXPIRED` / `GUEST_AUTHORIZATION_REVOKED` | window closed — rejoin requires a fresh link |
| 403 | `INVALID_TOKEN` | bad/expired guest token — a *new* `POST /guest/identify` creates a distinct identity (display-name collisions stay distinct; attribution is by record, not name) |

**Audit**: `guest.rejoined` / `guest.entry_refused`.

---

### Non-correlation guarantee (C3)

No endpoint accepts or returns any cross-meeting guest key. Different meetings ⇒ different
authorizations ⇒ disjoint guest identities, by construction.
