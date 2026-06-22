# Contract: Organizations, domains & members

Conventions: [README.md](./README.md). All endpoints **Authenticated**; org-scoped routes
(`/orgs/:orgId/...`) additionally require an ACTIVE membership in `:orgId` plus the listed
permission (FR-017 matrix; default-deny). Permissions marked **privileged** are MFA-gated
(`403 MFA_ENROLLMENT_REQUIRED` until the Owner/Admin enrolls — FR-028). Cross-tenant ids →
**404** (research R9). Every 403 emits `access.denied`.

---

## POST /orgs

Create an organization; creator becomes Owner (FR-007). Requires verified email (FR-001);
no org permission (any verified, org-less account).

**Request** `{ "name": "Serenity Therapy Practice" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "organization": { "id", "name", "invitationValidityDays", "createdAt" }, "membership": MembershipView }` | created; actor is OWNER |
| 403 | `EMAIL_NOT_VERIFIED` | FR-001 gate |
| 409 | `ALREADY_IN_ORGANIZATION` | single-active-org rule (FR-008) |

**Audit**: `org.created`, plus the owner membership creation.

## GET /orgs/:orgId — permission `org:settings:read`

Allowed: Owner, Admin, Host, Assistant, Auditor (matrix row "View organization profile &
settings"; Participant → 403).

**200** `{ "organization": { "id", "name", "invitationValidityDays", "domains": string[], "createdAt" } }`

## PATCH /orgs/:orgId — permission `org:settings:update` (privileged: Owner, Admin)

**Request** `{ "name"?: string, "invitationValidityDays"?: number }` (1–30 — FR-020)

| Status | Code | When |
|---|---|---|
| 200 | updated organization | |
| 400 | `VALIDATION_FAILED` | validity outside 1–30 |
| 403 | `PERMISSION_DENIED` / `MFA_ENROLLMENT_REQUIRED` | |

**Audit**: `org.settings_updated` (old/new values).

## Domain restrictions (FR-024..FR-026)

### GET /orgs/:orgId/domains — permission `org:settings:read`
**200** `{ "items": [ { "domain": "firm.com", "createdAt": string } ] }`

### POST /orgs/:orgId/domains — permission `org:domains:manage` (privileged: Owner, Admin)
**Request** `{ "domain": "firm.com" }` (lowercased; exact label — subdomains are separate entries, FR-025)

| Status | Code | When |
|---|---|---|
| 201 | domain row | added |
| 400 | `VALIDATION_FAILED` | not a valid domain label |
| 409 | `DOMAIN_ALREADY_LISTED` | already listed (explicit state conflict — Article XII) |

**Audit**: `org.domain_added` (old/new list).

### DELETE /orgs/:orgId/domains/:domain — permission `org:domains:manage` (privileged)
**204**; 404 if not listed. **Audit**: `org.domain_removed` (old/new list).

## Member directory & lifecycle

### GET /orgs/:orgId/members — permission `member:read`
Allowed: Owner, Admin, Host, Assistant, Auditor (Participant → 403).
Query: `?status=ACTIVE|REVOKED&limit&cursor`.

**200** `{ "items": MembershipView[], "nextCursor": string|null }`

### PATCH /orgs/:orgId/members/:membershipId/role
Permission: `member:role:update` (Owner, Admin — privileged); granting **or** demoting
OWNER/ADMIN additionally requires `member:role:update:privileged` (Owner only — FR-017).

**Request** `{ "role": "ADMIN" }`

| Status | Code | When |
|---|---|---|
| 200 | updated MembershipView | effective immediately, active sessions included (FR-016) |
| 403 | `PERMISSION_DENIED` | Admin touching Owner/Admin role; self-escalation |
| 404 | `NOT_FOUND` | unknown/foreign membership |
| 409 | `LAST_OWNER` | would remove the last Owner (FR-009) |
| 409 | `NOT_IN_ORGANIZATION` | membership not ACTIVE |

Concurrency: last-write-wins; **both** changes audited (spec edge case).
**Audit**: `membership.role_changed` (actor, target, old/new role).

### DELETE /orgs/:orgId/members/:membershipId
Permission: `member:revoke` (Owner, Admin — privileged); revoking OWNER/ADMIN members
requires `member:revoke:privileged` (Owner only).

| Status | Code | When |
|---|---|---|
| 204 | | membership REVOKED; **target's sessions terminated in-transaction** (FR-011) |
| 403 / 404 / 409 | as for role change; `LAST_OWNER` applies | |

**Audit**: `membership.revoked` (role held at revocation recorded).

### POST /orgs/:orgId/members/:membershipId/mfa-reset
Permission: `member:mfa:reset` — Owner for any member; Admin for non-privileged members only
(FR-032). Privileged (MFA-gated).

| Status | Code | When |
|---|---|---|
| 204 | | target's factor + recovery codes removed; target must re-enroll; grants no access |
| 403 | `PERMISSION_DENIED` | Admin targeting Owner/Admin |
| 409 | `MFA_NOT_ENROLLED` | target has no enrollment |

**Audit**: `mfa.reset` (actor ≠ target).

### POST /orgs/:orgId/members/:membershipId/password-reset
Permission: `member:password:force-reset` — same actor rules as MFA reset (FR-017 row).
**202** — reset email dispatched to the member and their sessions revoked.
**Audit**: `member.password_reset_forced`, `session.revoked` (bulk).

### POST /orgs/:orgId/members/me/leave
Self-service exit (no permission row needed — own membership).

| Status | Code | When |
|---|---|---|
| 204 | | membership REVOKED (self), sessions for org context unaffected account-wide |
| 409 | `LAST_OWNER` | sole Owner cannot leave (FR-009 / spec self-targeting edge case) |

**Audit**: `membership.left`.
