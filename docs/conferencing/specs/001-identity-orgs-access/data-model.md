# Data Model: Identity, Organizations & Access Control (001)

**Date**: 2026-06-11 · **Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md)

Additive changes to `packages/database/prisma/schema.prisma` only. The existing
`ServiceHealth` model is untouched; no other feature's models exist yet. Generator/datasource
blocks stay as-is (Prisma 7, `prisma-client` provider, ESM output to `src/generated/prisma`,
no `url` in schema — `prisma.config.ts` owns the connection).

## Conventions

- IDs: `String @id @default(uuid())` (matches `ServiceHealth`).
- Timestamps: `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt` where rows mutate.
- Emails and domains are stored **lowercased** by the application; uniqueness is on the stored value.
- Secrets are never stored recoverably except the AES-256-GCM-encrypted TOTP secret (see research R15).
- **Tenant scoping**: every org-owned model carries `organizationId` + relation + leading index;
  access goes through `createTenantClient` (research R9). Account-owned models are keyed by `accountId`.

## Enums

```prisma
enum OrgRole {
  OWNER
  ADMIN
  HOST          // "Host/Practitioner" — vertical relabeling is i18n-only (spec Assumptions)
  ASSISTANT
  PARTICIPANT   // "Participant/Client"
  AUDITOR       // strictly read-only (FR-014)
}

enum MembershipStatus {
  ACTIVE
  REVOKED
}

enum InvitationStatus {
  PENDING
  ACCEPTED
  EXPIRED
  REVOKED
  SUPERSEDED
}

enum VerificationPurpose {
  EMAIL_VERIFY
  PASSWORD_RESET
  EMAIL_CHANGE
}

enum MfaState {
  DISABLED
  PENDING   // secret provisioned, awaiting confirmation code (research R4)
  ENABLED
}

enum AuditActorType {
  ACCOUNT
  GUEST
  SYSTEM
}
```

## Models

### Account (account-owned; exists independently of any org — spec Key Entities)

```prisma
model Account {
  id                 String    @id @default(uuid())
  email              String    @unique            // lowercased; pseudonymized on erasure
  emailVerifiedAt    DateTime?                    // null until FR-001 verification
  displayName        String
  passwordHash       String                       // argon2id PHC string (research R5)
  passwordUpdatedAt  DateTime  @default(now())
  failedSignInCount  Int       @default(0)        // FR-003; covers password + MFA failures
  lockedUntil        DateTime?                    // 15-min lockout window
  mfaState           MfaState  @default(DISABLED)
  mfaSecretEnc       String?                      // AES-256-GCM(base64) TOTP secret; null unless PENDING/ENABLED
  mfaEnabledAt       DateTime?
  erasedAt           DateTime?                    // FR-042: anonymized, row retained as pseudonymous ref
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  memberships        Membership[]
  sessions           Session[]
  recoveryCodes      MfaRecoveryCode[]
  verificationTokens VerificationToken[]
  termsAcceptances   TermsAcceptance[]
  sentInvitations    Invitation[]        @relation("InvitationInviter")
  acceptedInvitations Invitation[]       @relation("InvitationAcceptor")
}
```

Validation (DTO/Zod layer): email RFC format, displayName 1–80 chars, password policy per
research R5. State rules: `mfaSecretEnc` cleared on MFA reset; erasure sets
`email = "erased+<id>@erased.invalid"`, `displayName = "Erased user"`, `passwordHash` to an
unusable sentinel, `mfaState = DISABLED`, and revokes sessions.

### Session (account-owned; FR-005, research R7)

```prisma
model Session {
  id               String    @id @default(uuid())
  accountId        String
  refreshTokenHash String    @unique              // SHA-256 of current refresh token (rotated)
  userAgent        String?                        // coarse device label; no IP at MVP (research, assumption 6)
  createdAt        DateTime  @default(now())
  lastUsedAt       DateTime  @default(now())      // sliding idle expiry (7 d)
  absoluteExpiresAt DateTime                      // hard cap (30 d)
  revokedAt        DateTime?
  revokedReason    String?                        // 'signout' | 'password_change' | 'membership_revoked' | 'reuse_detected' | 'expired' | 'user_revoked' | 'admin_action'

  account Account @relation(fields: [accountId], references: [id])

  @@index([accountId])
  @@index([absoluteExpiresAt])                    // sweeper scan (research R12)
}
```

State transitions: active → revoked (reason recorded, audited where trust-relevant);
rotation updates `refreshTokenHash` + `lastUsedAt` atomically; presenting a stale hash
revokes the session (`reuse_detected`).

### VerificationToken (account-owned; FR-001/FR-004/email change)

```prisma
model VerificationToken {
  id        String              @id @default(uuid())
  accountId String
  purpose   VerificationPurpose
  tokenHash String              @unique           // SHA-256; raw token only in the emailed link
  newEmail  String?                               // EMAIL_CHANGE only (lowercased)
  expiresAt DateTime                              // 24 h verify / 60 min reset / 24 h email change
  usedAt    DateTime?                             // single-use (FR-004)
  createdAt DateTime            @default(now())

  account Account @relation(fields: [accountId], references: [id])

  @@index([accountId, purpose])
}
```

Issuing a new token of the same purpose marks prior unused ones used (supersede).

### MfaRecoveryCode (account-owned; FR-030)

```prisma
model MfaRecoveryCode {
  id        String    @id @default(uuid())
  accountId String
  codeHash  String                                // SHA-256 of one code; raw shown exactly once
  usedAt    DateTime?
  createdAt DateTime  @default(now())

  account Account @relation(fields: [accountId], references: [id])

  @@unique([accountId, codeHash])
  @@index([accountId])
}
```

Regeneration deletes all rows for the account and inserts 10 fresh ones in one transaction.

### TermsAcceptance (account-owned; append-only — FR-041, Article VIII)

```prisma
model TermsAcceptance {
  id           String   @id @default(uuid())
  accountId    String
  termsVersion String
  acceptedAt   DateTime @default(now())

  account Account @relation(fields: [accountId], references: [id])

  @@index([accountId])
}
```

No update/delete code paths; database-level append-only triggers join with feature 009
(`prisma/migrations-extra/append_only.sql`).

### Organization (the tenant boundary — FR-007, FR-010)

```prisma
model Organization {
  id                     String   @id @default(uuid())
  name                   String
  invitationValidityDays Int      @default(7)     // FR-020: app-validated 1–30
  createdByAccountId     String
  createdAt              DateTime @default(now())
  updatedAt              DateTime @updatedAt

  memberships         Membership[]
  invitations         Invitation[]
  domains             OrganizationDomain[]
  guestAuthorizations GuestJoinAuthorization[]
  guestIdentities     GuestIdentity[]
  auditEvents         AuditEvent[]
}
```

`invitationValidityDays` 1–30 enforced by DTO validation (declarative CHECK not available in
Prisma; deliberately app-level since only two write paths exist — recorded trade-off).

### Membership (account↔org with role + status — FR-008/FR-012, research R2)

```prisma
model Membership {
  id             String           @id @default(uuid())
  organizationId String
  accountId      String
  role           OrgRole
  status         MembershipStatus @default(ACTIVE)
  invitationId   String?          @unique          // provenance: which invite created it (null for org creator)
  createdAt      DateTime         @default(now())
  updatedAt      DateTime         @updatedAt
  revokedAt      DateTime?

  organization Organization @relation(fields: [organizationId], references: [id])
  account      Account      @relation(fields: [accountId], references: [id])
  invitation   Invitation?  @relation(fields: [invitationId], references: [id])

  @@index([organizationId, status])
  @@index([accountId, status])
}
```

**Raw-SQL constraint** (research R13, in this feature's migration +
`prisma/migrations-extra/identity_constraints.sql`):

```sql
CREATE UNIQUE INDEX "membership_one_active_per_account"
  ON "Membership"("accountId") WHERE "status" = 'ACTIVE';
```

Invariants: last-Owner protection (FR-009) enforced transactionally — role change/revocation
counts remaining `ACTIVE` Owners `FOR UPDATE` before committing; violations → 409. Role
changes are last-write-wins with both changes audited (spec edge case). Revocation revokes
the member's sessions in the same transaction (FR-011).

### Invitation (FR-018..FR-023)

```prisma
model Invitation {
  id                 String           @id @default(uuid())
  organizationId     String
  email              String                          // lowercased invitee address; bound to address, not account
  role               OrgRole
  status             InvitationStatus @default(PENDING)
  tokenHash          String           @unique        // SHA-256 of the emailed token
  invitedByAccountId String
  acceptedByAccountId String?
  supersededById     String?          @unique        // the newer invitation that replaced this one
  createdAt          DateTime         @default(now())
  expiresAt          DateTime                        // createdAt + org.invitationValidityDays
  statusChangedAt    DateTime         @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])
  invitedBy    Account      @relation("InvitationInviter", fields: [invitedByAccountId], references: [id])
  acceptedBy   Account?     @relation("InvitationAcceptor", fields: [acceptedByAccountId], references: [id])
  supersededBy Invitation?  @relation("InvitationSupersede", fields: [supersededById], references: [id])
  supersedes   Invitation?  @relation("InvitationSupersede")
  membership   Membership?

  @@index([organizationId, status])
  @@index([organizationId, email])
  @@index([status, expiresAt])                       // expiry sweeper (research R12)
}
```

**Raw-SQL constraint** (FR-021 — at most one live invite per address per org):

```sql
CREATE UNIQUE INDEX "invitation_one_pending_per_email_org"
  ON "Invitation"("organizationId", "email") WHERE "status" = 'PENDING';
```

State machine (Article XII — invalid transitions rejected with 409):
`PENDING → ACCEPTED | EXPIRED | REVOKED | SUPERSEDED`; all four are terminal. Acceptance
re-validates status, expiry, domain restriction, and single-org rule in one transaction
(FR-022). Full lifecycle history lives in `AuditEvent` (FR-023); the row keeps current
status + `statusChangedAt`.

### OrganizationDomain (FR-024..FR-026)

```prisma
model OrganizationDomain {
  id                 String   @id @default(uuid())
  organizationId     String
  domain             String                           // lowercased, exact label match (no subdomain wildcard)
  createdByAccountId String
  createdAt          DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id])

  @@unique([organizationId, domain])
  @@index([organizationId])
}
```

Zero rows = unrestricted. Add/remove are audited with old/new value (FR-026).

### GuestJoinAuthorization (placeholder meeting context — research R3)

```prisma
model GuestJoinAuthorization {
  id                 String    @id @default(uuid())
  organizationId     String
  meetingRef         String                           // opaque until feature 002 adds Meeting FK (additive)
  createdByAccountId String
  expiresAt          DateTime
  revokedAt          DateTime?
  createdAt          DateTime  @default(now())

  organization Organization    @relation(fields: [organizationId], references: [id])
  guests       GuestIdentity[]

  @@index([organizationId, meetingRef])
}
```

The signed join token's `jti` is this row's id; validation always re-checks
`expiresAt`/`revokedAt` server-side (FR-037).

### GuestIdentity (attribution anchor — FR-034..FR-039)

```prisma
model GuestIdentity {
  id                  String    @id @default(uuid())
  organizationId      String
  joinAuthorizationId String
  meetingRef          String                          // denormalized scope for log queries
  displayName         String                          // claimed; collisions allowed (attribution by record)
  createdAt           DateTime  @default(now())
  lastSeenAt          DateTime  @default(now())
  erasedAt            DateTime?                       // org-mediated erasure (FR-042)

  organization      Organization           @relation(fields: [organizationId], references: [id])
  joinAuthorization GuestJoinAuthorization @relation(fields: [joinAuthorizationId], references: [id])

  @@index([organizationId, meetingRef])
  @@index([joinAuthorizationId])
}
```

Data minimization (FR-039): display name + scope + timestamps only — no email/phone/credential
columns exist by construction. Reconnect dedupe is by guest session token → `id`, never by
name (research R3). No cross-meeting correlation key exists.

### AuditEvent (recording interface until feature 009's backbone — FR-040, research R10)

```prisma
model AuditEvent {
  id             String         @id @default(uuid())
  organizationId String?                              // null for pre-org account events (sign-up, sign-in)
  actorType      AuditActorType
  actorAccountId String?                              // pseudonymous ref survives erasure
  actorGuestId   String?
  action         String                               // namespaced verb, e.g. 'invitation.accepted', 'access.denied'
  targetType     String?                              // 'Account' | 'Membership' | 'Invitation' | ...
  targetId       String?
  oldValue       Json?                                // e.g. { "role": "HOST" }
  newValue       Json?
  correlationId  String                               // Article XIII; flows from x-correlation-id
  createdAt      DateTime       @default(now())

  organization Organization? @relation(fields: [organizationId], references: [id])

  @@index([organizationId, createdAt(sort: Desc)])
  @@index([actorAccountId])
  @@index([targetType, targetId])
}
```

Append-only **by convention** in 001 (create+read repository only); hash chain + DB triggers
land with feature 009 per `prisma/migrations-extra/append_only.sql` (recorded exception in
plan.md). Payload rule: `oldValue`/`newValue` never contain credentials, secrets, tokens, or
session identifiers (FR-043) — enforced by typed event constructors in `AuditModule`.

**Org-stamping rule**: events concerning an account that holds an ACTIVE membership are
recorded with that membership's `organizationId`, so US7's org-scoped history includes member
lockouts, password resets/changes, and MFA lifecycle events. `organizationId` stays null only
when the actor/target has no active membership at record time (e.g., sign-up, pre-org
sign-ins) — those events become reachable to the account holder via `GET /me/export` and to
the platform operator via feature 014.

## Event action catalog (FR-040 enumeration)

`account.created`, `account.email_verified`, `account.email_change_requested`,
`account.email_changed`, `account.signin_succeeded`, `account.signin_failed`,
`account.signed_out`, `account.locked_out`, `account.password_changed`,
`account.password_reset_requested`, `account.password_reset_completed`,
`account.exported`, `account.erased`, `terms.accepted`,
`session.revoked`, `session.reuse_detected`,
`mfa.enrollment_started`, `mfa.enrolled`, `mfa.challenge_succeeded`, `mfa.challenge_failed`,
`mfa.recovery_code_used`, `mfa.recovery_codes_regenerated`, `mfa.reset`,
`org.created`, `org.settings_updated`, `org.domain_added`, `org.domain_removed`,
`membership.role_changed`, `membership.revoked`, `membership.left`,
`invitation.created`, `invitation.superseded`, `invitation.revoked`, `invitation.expired`,
`invitation.accepted`, `invitation.acceptance_refused`, `invitation.rejected_domain`,
`guest.authorization_created`, `guest.authorization_revoked`, `guest.identified`,
`guest.rejoined`, `guest.entry_refused`, `guest.erased`,
`access.denied`, `member.password_reset_forced`.

## Migration plan

1. `pnpm --filter @repo/database migrate:dev -- --name identity_orgs_access --create-only`
2. Append the two partial unique indexes (above) to the generated `migration.sql`.
3. Mirror those statements into `packages/database/prisma/migrations-extra/identity_constraints.sql`
   (new append-only file, per Article XVI convention).
4. `pnpm --filter @repo/database migrate:dev` to apply, then `pnpm db:generate`.
5. Re-export new model types + `createTenantClient` from `packages/database/src/index.ts`.

Strictly additive: `ServiceHealth` and the init migration are untouched; future features
(002 Meeting FK on `meetingRef`, 009 audit hardening) attach additively.
