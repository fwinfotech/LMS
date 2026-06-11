# Contract: Join links (host & participant)

Conventions & codes: [README.md](./README.md). Design: research R3/R7; spec FR-017..FR-023, US3.
Links reuse the **feature-001 signed-token pattern** (`TokenService`, new purposes `meeting_host` /
`meeting_participant`) with a server-authoritative `JoinLink` row re-checked on every use.
Participant join resolves identity via the **feature-001 guest model** (no account — Article III).

---

## Member endpoints (issue / list / revoke)

### POST /orgs/:orgId/meetings/:meetingId/join-links

Issue an additional join link (one host + one participant link are auto-issued at creation; this
mints more, e.g. a fresh participant link or a per-occurrence link). Permission: `meeting:update`.

**Request**

```jsonc
{ "role": "PARTICIPANT",                 // or "HOST"
  "occurrenceId": "<uuid>" }             // optional; for recurring, defaults to per-occurrence (FR-021)
```

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "joinLink": JoinLinkDto }` | `url` carries the raw signed token (returned once, to the issuer); `validFrom`/`validUntil` set from the join window (R7) |
| 403 | `PERMISSION_DENIED` | lacks `meeting:update` |
| 409 | `INVALID_MEETING_STATE` | meeting/occurrence cancelled or ended |

**Audit**: `joinlink.issued` (role, scope, validUntil — never the token).

### GET /orgs/:orgId/meetings/:meetingId/join-links

Permission: `meeting:read` / `meeting:read:any`. **200** `{ "items": JoinLinkDto[] }` — `url` is
**omitted** on list (the raw token is shown only at issuance); each row shows role, scope, window,
and `revokedAt`.

### DELETE /orgs/:orgId/meetings/:meetingId/join-links/:linkId

Revoke a link. Permission: `meeting:update`. **204**; 404 unknown/foreign id; 409 `JOIN_LINK_REVOKED`
if already revoked (explicit state conflict — Article XII, mirrors 001 guest-authorization revoke).
**Audit**: `joinlink.revoked`.

> Cancelling a meeting/occurrence (see [meetings.md](./meetings.md) / [occurrences.md](./occurrences.md))
> revokes its links automatically; this endpoint is for explicit revocation without cancelling.

---

## Public endpoints (resolve / join) — `@Public()`

### POST /join/resolve

Resolve a join token to its meeting/occurrence state **without** admitting — drives the
participant-facing "starts at <local time>" / "not yet started" / "cancelled" / "ended" screens
(US2-AS3/AS5/AS6, US4-AS2). The DB row is authoritative, not the JWT (FR-019).

**Request** `{ "token": "<signed join token>" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "meeting": PublicMeetingDto, "role": "HOST"\|"PARTICIPANT", "joinState": "OPEN"\|"NOT_YET_STARTED"\|"ENDED"\|"CANCELLED", "startsAt", "timezone" }` | valid link; `joinState` computed from the window (R7) + status. Client renders `startsAt` in the **viewer's** local zone. |
| 403 | `JOIN_LINK_INVALID` | bad signature / wrong purpose / unknown link |
| 403 | `JOIN_LINK_REVOKED` | link revoked (FR-019) |
| 403 | `JOIN_LINK_EXPIRED` | past validity window (FR-019) |
| 403 | `LINK_SCOPE_MISMATCH` | token's meeting/occurrence ≠ the link row's scope (FR-018) |

`PublicMeetingDto = { id, title, timezone, durationMinutes, occurrenceId: string|null }` — minimal,
no host PII, no template internals.

**Audit**: resolution that is refused records `guest.entry_refused` (reusing the 001 guest refusal
event) with reason; a successful resolve is not itself a trust-relevant state change (no identity
created yet) and is not audited.

### POST /join/participant

Low-friction participant join: exchange a valid **participant** link + a claimed display name for a
guest identity, **within the join window** (FR-020/FR-022, US3-AS1). This composes the feature-001
guest flow: the link's backing `GuestJoinAuthorization` (scoped to the occurrence/meeting via
`meetingRef`) is created/looked up, then the standard `POST /guest/identify` logic runs.

**Request** `{ "token": "<participant join token>", "displayName": "Asha" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "guest": GuestDto, "guestToken": "<JWT purpose:'guest_session'>", "meeting": PublicMeetingDto }` | identity created (display name only — no account/password/email, Article III); hands off to lobby/admission (feature 003) at the next step |
| 400 | `VALIDATION_FAILED` | displayName empty / > 80 chars |
| 403 | `JOIN_LINK_INVALID`/`_REVOKED`/`_EXPIRED`/`LINK_SCOPE_MISMATCH` | as above — **no identity created** |
| 409 | `MEETING_NOT_STARTED` | before join window opens (body carries `startsAt`+`timezone`) (FR-020/US2-AS3) |
| 409 | `MEETING_ENDED` | after end + grace (US2-AS6) |
| 409 | `MEETING_CANCELLED` | meeting/occurrence cancelled (US4-AS2) |

**Audit**: `guest.identified` on success (the joiner's attribution anchor — FR-022); refusals →
`guest.entry_refused`. **Participant identity has participant scope only and can never perform a host
action** (FR-022/US3-AS2) — host capabilities require a `meeting_host` token, which the participant
path never issues.

### POST /join/host

Host join: exchange a valid **host** link for host privileges for that meeting only (FR-017/FR-022,
US3-AS3). For an authenticated member the host link confirms host scope; the response carries a
short-lived host-scoped token consumed by features 003/004.

**Request** `{ "token": "<host join token>" }`

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "role": "HOST", "meeting": PublicMeetingDto, "hostToken": "<short-lived host-scoped token>" }` | granted host privileges for that meeting only |
| 403 | `JOIN_LINK_INVALID`/`_REVOKED`/`_EXPIRED`/`LINK_SCOPE_MISMATCH` | as above |
| 409 | `MEETING_ENDED` / `MEETING_CANCELLED` | terminal state |

**Audit**: host entry is recorded at the admission/session boundary (feature 003/004); this feature
issues the scoped token and revokes it implicitly on cancel via the underlying `JoinLink` row.

---

### Scope & privilege invariants (SC-005, US3)

- A link admits **only** to the meeting/occurrence it was issued for (`LINK_SCOPE_MISMATCH`
  otherwise) — FR-018, US3-AS4.
- A participant link **never** yields host capability — FR-017/FR-022, US3-AS2 (privilege-separation
  test).
- An expired/revoked link **never** creates a usable identity — FR-019, US3-AS5.
- For recurring series, per-occurrence links admit only to their occurrence — FR-021, US3-AS6.
