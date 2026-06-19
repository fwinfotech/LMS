# Data Model: Users & Profiles

**Feature ID:** `010-users-profiles`

## Aggregates & entities

### UserProfile (aggregate root)
Self-managed personal information + preferences for one account; one profile per account. Preferences are
folded into the profile (no separate table). (inferred)

| Field | Type | Notes |
|---|---|---|
| `id` | uuid v7 | PK |
| `tenantId` | uuid | tenant scope (Art. IV) |
| `accountId` | uuid | unique; FK → 008 `Account` |
| `displayName` | string | 1–100 chars |
| `avatarUrl` | string \| null | http(s) URL (media-backed key deferred to 013) |
| `phone` | string \| null | **consent-gated PII** (purpose `contact_details`) |
| `locale` | string | default `en` |
| `timezone` | string | default `Asia/Kolkata` (IST) |
| `notifyEmail` / `notifyPush` / `notifyInApp` | boolean | default `true` |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp | soft-delete |

### Invitation (aggregate root)
A pending request to join an organization with an assigned role.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid v7 | PK |
| `tenantId` | uuid | tenant scope |
| `email` | string | normalized invitee address |
| `role` | string | role to assign on accept |
| `status` | string | `pending` \| `accepted` \| `expired` \| `revoked` |
| `tokenHash` | string | sha256 of the accept token (raw token never stored) |
| `invitedBy` | uuid | issuing admin account |
| `expiresAt` | timestamp | now + 7 days |
| `acceptedAt` / `revokedAt` | timestamp \| null | terminal-state stamps |
| `createdAt` | timestamp | |

### Member (read model)
Composed from 008's `Account` (email, role, status) + `UserProfile` (displayName). Surfaced via
`MemberQueryRepository`; role/status are owned and mutated by 008.

## Value objects
- **NotificationPrefs** — `{ email, push, inApp }` booleans.
- **EmailAddress** (reused from 008) — format + normalization; uniqueness within tenant.
- **Locale / TimezoneId** (reused from 007/shared-kernel) — validated language and IANA timezone.
- **Display name / avatar URL / phone** validators — length, http(s) scheme, and `^\+?[0-9 ()-]{6,20}$`.

## Invariants
- A member belongs to **exactly one** organization (`tenant_id` on every row; reads tenant-filtered).
- **One live pending invitation per (tenant, email)** — partial-unique index `WHERE pending`; a repeated
  invite to a live pending address returns the same invitation; a time-expired one is reconciled to
  `expired` before a fresh one is issued.
- An invitation may be **accepted only while pending and within the validity window**; **revoked only
  while pending**.
- A member account is created only on accepting a valid invitation, with the invited role.
- A consent-gated PII field (phone) is **stored only while `contact_details` consent is held**; on every
  persist a phone is dropped if consent is no longer held. (inferred)
- **No privilege escalation:** an admin cannot invite or assign a role above their own rank. (inferred)
- An **erased** subject's profile cannot be read or written. (inferred)

## Domain events (via transactional outbox)
- `MemberInvited` — on invite issued.
- `InvitationAccepted` — on accept.
- `InvitationRevoked` — on revoke.
- Role/status change events (`MemberRoleChanged`, member-status) are emitted by 008's account service,
  not duplicated here. (inferred)

## Audit records (append-only, hash-chained — Art. II/IX)
- `invitation.issued`, `invitation.accepted`, `invitation.revoked` (no PII in payload — role only).
- Role/status mutations audited by 008.

## Prisma models & indexes
- `UserProfile` → `@@index([tenantId])`, `accountId @unique`, `@@map("user_profile")`.
- `Invitation` → `@@index([tenantId, email])`, `@@index([tenantId, status])`, partial-unique
  `(tenant_id, email) WHERE status = 'pending'`, `@@map("invitation")`.
- Member identity/role/status read from 008 `Account` (`@@map("account")`).
