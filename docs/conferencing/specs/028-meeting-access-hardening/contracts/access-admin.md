# Admin access plane — passcode + invitee binding (US1/US2)

`AccessController` — base path `/orgs/:orgId/meetings/:meetingId/access`. All routes `@OrgScoped` + `TenantPrismaService`; a foreign `:orgId`/`:meetingId` → **404**. A HOST is own-scoped (only their own meetings). The raw passcode and the raw bound-link `url` are returned ONCE and never re-readable.

---

## POST `/orgs/:orgId/meetings/:meetingId/access/passcode` — set or rotate

- **Permission:** `meeting:update`. **Code:** `200`.
- **Request (`SetPasscodeDto`):**
  | field | type | rules |
  | --- | --- | --- |
  | `passcode` | string | required, length 1–256; the RAW passcode (stored as sha256; shown once) |
- **Response (`PasscodeStateDto`):** `{ id: uuid, meetingId: uuid, active: boolean, rotatedAt: date-time|null, revokedAt: date-time|null }`. First call creates; a later call rotates (`rotatedAt` set, `revokedAt` cleared).
- **Errors:** `422 PASSCODE_TOO_SHORT` (raw shorter than `MEETING_PASSCODE_MIN_LEN`, default 6); `404 NOT_FOUND` (foreign org / not the host's meeting).
- **Audit:** `meeting_access.passcode_set` (create) / `meeting_access.passcode_rotated` (rotate).

## DELETE `/orgs/:orgId/meetings/:meetingId/access/passcode` — revoke

- **Permission:** `meeting:update`. **Code:** `200`.
- **Response (`PasscodeStateDto`):** `active: false`. Removes the gate from NEW links (already-issued links keep their snapshot hash).
- **Errors:** `404 MEETING_PASSCODE_NOT_FOUND` (none active); `404 NOT_FOUND` (tenant/own-scope).
- **Audit:** `meeting_access.passcode_revoked`.

---

## POST `/orgs/:orgId/meetings/:meetingId/access/invitees` — create an invitee + bound link

- **Permission:** `meeting:update`. **Code:** `200`.
- **Request (`CreateBindingDto`):**
  | field | type | rules |
  | --- | --- | --- |
  | `label` | string | required, length 1–120; a non-PII handle (e.g. "Client A") |
  | `role` | enum `HOST` \| `PARTICIPANT` | required; the role of the bound link |
  | `occurrenceId` | uuid | optional; per-occurrence binding scope (recurring) |
  | `withPasscode` | boolean | optional; when true the bound link also carries the meeting's active passcode gate (snapshots its hash) |
  | `reproofRequired` | boolean | optional; when true a reconnecting guest must re-prove (US3) |
- **Response (`CreateBindingResponseDto`):** `{ inviteeId: uuid, joinLinkId: uuid, url: string, label: string }`. The `url` (raw shareable bound link) is returned ONCE.
- **Errors:** `409 INVITEE_LABEL_TAKEN` (duplicate label, `@@unique([meetingId, label])`); `404 NOT_FOUND` (foreign org / not the host's meeting / unknown occurrence).
- **Audit:** `meeting_access.binding_created`.
- **Note:** the invitee + link are created in one flow via the 002 `JoinLinksService.issue` seam; `JoinLink.boundInviteeId` (authoritative) + `MeetingInvitee.boundJoinLinkId` are stamped.

## GET `/orgs/:orgId/meetings/:meetingId/access/invitees` — list

- **Permission:** `meeting:read`. **Code:** `200`.
- **Response (`InviteeListDto`):** `{ invitees: [{ id: uuid, label: string, boundJoinLinkId: uuid|null, revoked: boolean }] }`. A HOST own-scoped to a meeting they do not host gets an empty list.

## DELETE `/orgs/:orgId/meetings/:meetingId/access/invitees/:inviteeId` — revoke a binding

- **Permission:** `meeting:update`. **Code:** `204` (no content).
- Closes the binding for new redemptions; idempotent (revoking an already-revoked invitee is a no-op).
- **Errors:** `404 MEETING_INVITEE_NOT_FOUND` (unknown id or another org's / not the host's meeting).
