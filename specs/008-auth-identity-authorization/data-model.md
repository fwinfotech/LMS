# Data Model: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization`

## Aggregates & entities

### Account (aggregate root)
A person's identity, credential, role, and lockout state, scoped to exactly one organization. Credential
is folded into the account (no separate Credential table).

- `id` (uuid v7), `tenantId` (uuid)
- `email` (normalized lowercase; unique per tenant)
- `passwordHash` (argon2id; never plaintext)
- `status`: `pending` | `active` | `suspended`
- `emailVerified` (boolean)
- `role`: `super_admin` | `org_owner` | `org_admin` | `instructor` | `learner`
- `passwordChangedAt`, `failedLogins`, `lockedUntil`
- timestamps + `deletedAt` (soft delete)
- Behavior: `register` (→ pending, learner default), `verifyEmail` (→ active + verified),
  `assertActive`, `assertNotLocked`, `recordFailedLogin` (5 fails → lock 60 s), `recordSuccessfulLogin`,
  `changePassword`, `assignRole`, `deactivate`/`activate` (pending cannot be activated without verify).
- Emits: `AccountRegistered`, `AccountVerified`, `PasswordChanged`, `RoleChanged`, `MemberDeactivated`,
  `MemberActivated`.

### Session
An authenticated context for one account on one device, with refresh-token-family rotation state.

- `id`, `tenantId`, `accountId`, `familyId`
- `currentJti` (the only refresh JTI accepted right now; rotation replaces it)
- `device`, `ip`, `lastActiveAt`, `expiresAt`, `revokedAt`
- A session is actionable iff `revokedAt is null` and `expiresAt > now`.

### VerificationChallenge
A single-use, expiring proof of email control — used for both sign-up confirmation and password reset.

- `id`, `tenantId`, `accountId`
- `type`: `email_verify` | `password_reset`
- `tokenHash` (stored hashed; raw token only delivered to the user)
- `expiresAt`, `usedAt`

## Value objects
- **EmailAddress** — trims + lowercases, validates format; equality by normalized value.
- **Password policy** (`assertPasswordStrength`) — ≥10 chars, at least one letter and one digit.
- **RoleName + rank** — `super_admin`(5) > `org_owner`(4) > `org_admin`(3) > `instructor`(2) >
  `learner`(1); `atLeast(actor, required)` compares ranks.
- **Principal** — `{ accountId, tenantId, role }` carried by the access token.

## Invariants
- **One-tenant scope:** every account, session, and challenge carries `tenantId`; email is unique per
  tenant (`@@unique([tenantId, email])`); no cross-tenant read/action path (INV-1).
- **Reuse-detection:** replaying a rotated-away refresh token revokes the whole `familyId` (INV-3).
- **Session revocation on credential/role change:** password reset/change AND role change revoke all of
  the account's sessions (INV-4 / FR-007 / FR-013 / FR-014).
- **Lockout:** 5 consecutive failed logins → locked 60 s (FR-016 / SC-007).
- **Single-use challenges:** a used or expired `VerificationChallenge` is rejected (FR-002).
- **Verification gate:** an unverified/non-active account is refused protected actions (FR-001).

## Domain events (via outbox)
`AccountRegistered`, `AccountVerified`, `PasswordChanged`, `RoleChanged`, `MemberDeactivated`,
`MemberActivated` — written in the same transaction as the state change; relayed by the 003 dispatcher.

## Prisma models
`Account`, `Session`, `VerificationChallenge` in `packages/database/prisma/schema.prisma`. Note: there
is **no tenant FK** on these tables (tenancy enforced in the application layer + composite indexes).

## Indexes
- `Account`: `@@unique([tenantId, email])`, `@@index([tenantId])`
- `Session`: `@@index([tenantId, accountId])`, `@@index([familyId])`
- `VerificationChallenge`: `@@index([tenantId, accountId, type])`

## Deferred (not modeled in this slice)
`MfaEnrollment`, `RecoveryCode`, separate `Credential`, `PasswordResetToken` (reused
`VerificationChallenge`), `RoleAssignment` (role folded onto `Account`), `ImpersonationGrant`.
