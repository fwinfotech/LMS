# Contract: Invitations

Conventions: [README.md](./README.md). Lifecycle per FR-018..FR-023; statuses
`PENDING → ACCEPTED | EXPIRED | REVOKED | SUPERSEDED` (terminal). Raw invitation tokens
travel only in the emailed link; the DB stores a hash (research R15).

---

## POST /orgs/:orgId/invitations

Permission: `invitation:create` (Owner, Admin — privileged/MFA-gated). Inviting role
`OWNER`/`ADMIN` additionally requires `invitation:create:privileged` (Owner only — FR-017).

**Request** `{ "email": "colleague@firm.com", "role": "HOST" }`

| Status | Body / code | When |
|---|---|---|
| 201 | `{ "invitation": InvitationView, "supersededInvitationId": string \| null }` | created (expiry = now + org validity, FR-020); email dispatched; a prior PENDING invite for the address is marked SUPERSEDED (FR-021) |
| 400 | `VALIDATION_FAILED` | bad email/role |
| 403 | `PERMISSION_DENIED` | Admin inviting Owner/Admin; non-privileged actor |
| 403 | `MFA_ENROLLMENT_REQUIRED` | FR-028 |
| 409 | `ORG_DOMAIN_RESTRICTED` | address outside configured domains (FR-024); **rejected attempt audited** (`invitation.rejected_domain`) |
| 409 | `ALREADY_IN_ORGANIZATION` (`details.target: "invitee"`) | address belongs to an ACTIVE member of this org |

**Audit**: `invitation.created` (+ `invitation.superseded` when applicable).

## GET /orgs/:orgId/invitations

Permission: `invitation:read` (Owner, Admin, Auditor — FR-017 "View invitation history").
Query: `?status=&email=&limit=&cursor=`. Email lookup is tenant-scoped by construction —
never matches other orgs' invites (US7-AS5).

**200** `{ "items": InvitationView[], "nextCursor": string|null }`

## DELETE /orgs/:orgId/invitations/:invitationId

Permission: `invitation:revoke` (Owner, Admin — privileged).

| Status | Code | When |
|---|---|---|
| 204 | | PENDING → REVOKED; link dead immediately (FR-021) |
| 404 | `NOT_FOUND` | unknown/foreign id |
| 409 | `INVITATION_NOT_PENDING` | already accepted/expired/revoked/superseded (Article XII) |

**Audit**: `invitation.revoked`.

---

## GET /invitations/:token — Public

Preview for the acceptance page (renders org name, role, invited email). The raw token is
the lookup key (hashed server-side); responses are safe for an unauthenticated viewer.

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "organizationName": string, "role": OrgRole, "email": string, "status": "PENDING", "expiresAt": string }` | live invitation |
| 404 | `NOT_FOUND` | unknown token |
| 409 | `INVITATION_EXPIRED` / `INVITATION_REVOKED` / `INVITATION_NOT_PENDING` | terminal status (clear outcome per US1-AS5) |

## POST /invitations/:token/accept — Authenticated

The invitee signs up (or signs in) with the invited address first, then accepts. Acceptance
re-validates **everything** in one transaction (FR-022): status, expiry instant, domain
restriction (FR-024 re-check), single-active-org rule (FR-008), email match, verified email.

**Request** `{}` (actor + token carry all context)

| Status | Body / code | When |
|---|---|---|
| 200 | `{ "membership": MembershipView, "organization": { "id", "name" } }` | ACTIVE membership with exactly the granted role (FR-019) |
| 403 | `EMAIL_NOT_VERIFIED` | FR-001 gate |
| 403 | `INVITATION_EMAIL_MISMATCH` | signed-in account's email ≠ invited address (invites bind to the address — spec edge case) |
| 404 | `NOT_FOUND` | unknown token |
| 409 | `INVITATION_EXPIRED` | past expiry (sweeper may not have run yet — use-time check is authoritative, research R12) |
| 409 | `INVITATION_REVOKED` / `INVITATION_NOT_PENDING` | terminal status |
| 409 | `ORG_DOMAIN_RESTRICTED` | address now out-of-domain (US5-AS3) |
| 409 | `ALREADY_IN_ORGANIZATION` | account has an ACTIVE membership elsewhere — told to leave it first (C2); **no partial membership created** |

**Audit**: `invitation.accepted` on success; `invitation.acceptance_refused`
(with specific reason) on every 4xx refusal (FR-023).
