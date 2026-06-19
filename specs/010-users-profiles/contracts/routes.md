# API Contracts: Users & Profiles

**Feature ID:** `010-users-profiles` · all routes under `/v1`, OpenAPI 3.1, typed error envelope (Art. X/XI).

## Profile & preferences (self-service)

### `GET /v1/me/profile`
Returns the caller's profile (displayName, avatarUrl, phone, locale, timezone, notifications). Auth
required. Creates a default profile on first read. Erased subject → `404` not-found.

### `PUT /v1/me/profile`
Body: `{ displayName?, avatarUrl?, phone? }`. Empty string clears an optional field; absent leaves it
unchanged.
- `403` `consent_required` — saving `phone` without `contact_details` consent (names the missing purpose).
- `422` validation — bad display name / avatar URL / phone format.

### `GET /v1/me/preferences`
Returns `{ locale, timezone, notifications }`. Auth required.

### `PUT /v1/me/preferences`
Body: `{ locale?, timezone?, notifyEmail?, notifyPush?, notifyInApp? }`.
- `422` validation — unknown locale or timezone.

## Invitations

### `POST /v1/invitations`
Admin invites a person. Body: `{ email, role }`. Auth + admin (`canManageMembers`). Rate-limited (20/60s).
Returns the invitation view incl. the accept token (until 021 delivers notifications).
- `403` not-allowed (not an admin) / role-above-rank (`canManageRole`).
- `422` unknown role / malformed email.
- `409` `member_email_taken` — lost the pending-unique race with no live winner.
- **Idempotent on email:** a repeated invite to a live pending address returns the same pending
  invitation (no duplicate).

### `POST /v1/invitations/accept` (public)
Body: `{ token, password, displayName? }`. Public — the invitee has no account yet; the token authenticates.
Rate-limited (10/60s). Creates the member account (008) + a default profile, marks the invitation accepted.
- `404` invitation not found (bad token).
- `409` invalid transition — not pending (already accepted/revoked) or expired; or `member_email_taken`
  if the address already has an account.

### `POST /v1/invitations/:id/revoke`
Admin revokes a pending invitation. Auth + admin. Returns `204`.
- `403` not-allowed.
- `404` invitation not found.
- `409` invalid transition — invitation is no longer pending.

## People management (admin)

### `GET /v1/users`
Tenant-scoped, paged/searchable/filterable people list. Query: `page?, limit?, q?, status?`. Auth + admin.
Returns `{ items, total, page, limit }`. Never reveals other organizations' members.
- `403` not-allowed (not an admin).

### `GET /v1/users/:id`
A single member (tenant-scoped). Auth + admin.
- `403` not-allowed. `404` member not found (incl. cross-org → not visible).

### `PATCH /v1/users/:id/role`
Body: `{ role }`. Delegated to 008 (policy + rank-bound + session revoke + audit). Returns `204`.
- `403` unknown role / not-allowed / role-above-rank.
- `404` target account not found (incl. cross-org).

### `PATCH /v1/users/:id/status`
Body: `{ active }`. Activate/deactivate, delegated to 008. Returns `204`.
- `403` not-allowed (incl. self-deactivation block).
- `404` target account not found (incl. cross-org).
