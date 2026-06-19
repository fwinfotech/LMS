# Data Model: SSO, SAML & MFA

**Feature ID:** `040-sso-saml-mfa`

Extends 008's `Account`/`Session` and 006's `POLICY_CATALOG`. All new records are tenant-scoped (Art. IV)
and carry no cross-tenant path. Secret material is stored only in protected form (Art. V / FR-017).

## Entities

### IdentityProviderConfig (aggregate root)
One organization's configuration for one federated sign-in source.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV); a provider is never visible/usable cross-org |
| `kind` | enum `oidc` \| `saml` | delegated-login (OIDC) or enterprise-federation (SAML) |
| `displayName` | string | shown on the org's sign-in button |
| `enabled` | boolean | disabled providers refuse new sign-ins |
| `configCiphertext` | bytes | encrypted blob: OIDC issuer/clientId/clientSecret/scopes, or SAML entityId/SSO URL/IdP cert/SP key (via `SecretBoxPort`) |
| `matchClaim` | enum `email` \| `subject` | how an asserted identity matches a member (FR-015) |
| `jitMode` | enum `disabled` \| `domain_allowlist` \| `any` | JIT creation rule |
| `jitEmailDomains` | string[] | verified-domain allow-list; empty + `domain_allowlist` ⇒ JIT disabled (FR-015) |
| timestamps + `deletedAt` | | soft-delete (Art. IX) |

Behavior: `configure`, `enable`/`disable`, `updateMatching`, `assertEnabled`. Emits
`IdentityProviderConfigured`. *(Social providers Google/Microsoft are `kind = oidc` configs whose secrets
come from `SocialProviderRegistry` presets; whether each is offered is the `permittedSocial` policy.)*

### FederatedIdentityLink
The binding between one member's account and one external identity at a provider.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `accountId` | UUID | the 008 `Account` this identity reaches |
| `providerId` | UUID | the `IdentityProviderConfig` |
| `externalSubject` | string | the stable identifier the provider asserts (`sub` / SAML NameID) |
| `linkedAt` | timestamp (UTC) | when bound |

The same person signing in the same way always reaches the same account; a member may have several links.

### MfaEnrollment
A member's active authenticator-app second factor. One per member.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `accountId` | UUID | the enrolling member (1:1) |
| `secretCiphertext` | bytes | TOTP seed, encrypted via `SecretBoxPort`; never returned after enrollment |
| `confirmedAt` | timestamp (UTC) \| null | becomes active only once confirmed with a current code |
| timestamps | | |

### RecoveryCode
A single-use backup code issued at second-factor enrollment.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `accountId` | UUID | owner |
| `codeHash` | string | hashed; raw code shown to the member only once at issue |
| `usedAt` | timestamp (UTC) \| null | single-use; set when consumed |
| `generationId` | UUID | the issue batch; regeneration creates a new batch and invalidates prior ones |

### FederationFlow
A short-lived, single-use record protecting one in-flight federated sign-in against CSRF/replay and
holding any pending link awaiting proof-of-control.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `providerId` | UUID | the provider this flow targets |
| `state` | string | random; matched on return (CSRF) |
| `nonce` | string \| null | OIDC nonce |
| `pkceVerifier` | string \| null | OIDC PKCE code-verifier |
| `pendingLinkAccountId` | UUID \| null | set when a local account match needs proof-of-control (D3) |
| `pendingExternalSubject` | string \| null | the subject to bind once proof succeeds |
| `expiresAt` | timestamp (UTC) | ~10-min TTL; swept |
| `consumedAt` | timestamp (UTC) \| null | single-use; claimed via guarded `updateMany` |

## Value objects

- **FederatedAssertion** — the validated result of an OIDC/SAML return: `{ externalSubject, email,
  displayName, emailVerified }`. Construction fails closed if signature/issuer/audience/expiry/`state`/
  `nonce` validation fails (FR-004); never carries the raw assertion downstream.
- **TotpSecret** — wraps the seed; `verify(code, now)` accepts a current code within ±1 30s window.
- **RecoveryCodeSet** — a fixed-size set of codes; exposes `raw[]` once at issue, persists only hashes.
- **SignInPolicy** — resolved from `POLICY_CATALOG` for an org: `{ ssoRequired, mfaRequired,
  permittedSocial: Set<'google'|'microsoft'>, jitMode, jitEmailDomains, ssoGracePeriodDays,
  mfaEnrollmentGraceDays }`. Pure; carries the grace-window math for D7.

## Read models
- **MyIdentities** — `{ links: { id, providerDisplayName, linkedAt }[], hasPassword: boolean,
  mfaActive: boolean }` for the self identity-management screen; powers the last-factor guard.
- **RecoveryCodeStatus** — `{ remaining: number }` (count only; never the codes).

## Invariants
- **One-tenant scope** — every config/link/enrollment/recovery-code/flow carries `tenantId`; a provider or
  link is never reachable cross-org (INV: `no-cross-tenant-federation`, SC-006).
- **Link-after-proof** — a provider-asserted email matching an existing **local** account never grants a
  session until proof-of-control succeeds; no `FederatedIdentityLink` is bound before then (INV:
  `link-after-proof`, FR-006).
- **At-most-one MFA enrollment per account** — DB unique `(tenantId, accountId)`; re-enroll while one is
  active is a 409.
- **MFA active only when confirmed** — an enrollment with `confirmedAt = null` does not satisfy a
  second-factor requirement.
- **Recovery code single-use** — a code consumed (set `usedAt`) can never succeed again; regeneration
  invalidates all prior `generationId` codes (FR-010, SC-004).
- **Last-factor guard** — a member cannot remove their last remaining way to sign in (last federated link
  when no password, or the only sign-in method) (INV: `last-factor`, FR-007, SC-008).
- **Assertion fail-closed** — a failed/cancelled/expired/replayed/tampered return grants no session
  (FR-004, SC-003).
- **Single-use flow** — a `FederationFlow` is consumed once; a replayed callback finds it already consumed
  and is refused.
- **No secret exposure** — secrets/seeds/recovery-codes are stored only protected and never logged or
  returned after single display (FR-017, SC-007).

## Domain events (via the 003 outbox)
`IdentityProviderConfigured`, `FederatedSignIn`, `IdentityLinked`, `IdentityUnlinked`, `MfaEnrolled`,
`MfaRemoved`, `RecoveryCodesRegenerated`, `RecoveryCodeUsed`, `SignInPolicyChanged` — appended in the same
transaction as the state change, single-owner (this feature), relayed by the 003 dispatcher; consumed by
audit (025) and notifications. Payloads carry ids only — never the assertion, secret, seed, or code.

## Prisma models

```prisma
model IdentityProviderConfig {
  id               String    @id @default(uuid(7)) @db.Uuid
  tenantId         String    @map("tenant_id") @db.Uuid
  kind             String    // 'oidc' | 'saml'
  displayName      String    @map("display_name")
  enabled          Boolean   @default(false)
  configCiphertext Bytes     @map("config_ciphertext")
  matchClaim       String    @default("email") @map("match_claim")
  jitMode          String    @default("domain_allowlist") @map("jit_mode")
  jitEmailDomains  String[]  @map("jit_email_domains")
  createdAt        DateTime  @default(now()) @map("created_at")
  updatedAt        DateTime  @updatedAt @map("updated_at")
  deletedAt        DateTime? @map("deleted_at")

  @@index([tenantId])
  @@map("identity_provider_config")
}

model FederatedIdentityLink {
  id              String   @id @default(uuid(7)) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  accountId       String   @map("account_id") @db.Uuid
  providerId      String   @map("provider_id") @db.Uuid
  externalSubject String   @map("external_subject")
  linkedAt        DateTime @default(now()) @map("linked_at")

  @@unique([tenantId, providerId, externalSubject])
  @@index([tenantId, accountId])
  @@map("federated_identity_link")
}

model MfaEnrollment {
  id               String    @id @default(uuid(7)) @db.Uuid
  tenantId         String    @map("tenant_id") @db.Uuid
  accountId        String    @map("account_id") @db.Uuid
  secretCiphertext Bytes     @map("secret_ciphertext")
  confirmedAt      DateTime? @map("confirmed_at")
  createdAt        DateTime  @default(now()) @map("created_at")
  updatedAt        DateTime  @updatedAt @map("updated_at")

  @@unique([tenantId, accountId])
  @@map("mfa_enrollment")
}

model RecoveryCode {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  accountId    String    @map("account_id") @db.Uuid
  codeHash     String    @map("code_hash")
  generationId String    @map("generation_id") @db.Uuid
  usedAt       DateTime? @map("used_at")

  @@index([tenantId, accountId, generationId])
  @@map("recovery_code")
}

model FederationFlow {
  id                    String    @id @default(uuid(7)) @db.Uuid
  tenantId              String    @map("tenant_id") @db.Uuid
  providerId            String    @map("provider_id") @db.Uuid
  state                 String    @unique
  nonce                 String?
  pkceVerifier          String?   @map("pkce_verifier")
  pendingLinkAccountId  String?   @map("pending_link_account_id") @db.Uuid
  pendingExternalSubject String?  @map("pending_external_subject")
  expiresAt             DateTime  @map("expires_at")
  consumedAt            DateTime? @map("consumed_at")

  @@index([tenantId, providerId])
  @@map("federation_flow")
}
```

*(As with 008's `Account`/`Session`, these tables carry `tenant_id` columns + composite indexes but no
DB-level tenant FK — tenancy is enforced in the application layer, Art. IV.)*

## Indexes
- `IdentityProviderConfig`: `@@index([tenantId])` — list an org's providers.
- `FederatedIdentityLink`: `@@unique([tenantId, providerId, externalSubject])` — the hot sign-in lookup +
  no-duplicate-link guard; `@@index([tenantId, accountId])` — a member's links.
- `MfaEnrollment`: `@@unique([tenantId, accountId])` — at-most-one + enrollment lookup.
- `RecoveryCode`: `@@index([tenantId, accountId, generationId])` — current-batch remaining count + claim.
- `FederationFlow`: `state @unique` — the single-use claim; `@@index([tenantId, providerId])` + sweep on
  `expiresAt`.

## Migration notes
- One migration adds the five tables above.
- Adds the new keys to the 006 `POLICY_CATALOG` (`ssoRequired`, `mfaRequired`, `permittedSocial`,
  `jitEmailDomains`, `ssoGracePeriodDays`, `mfaEnrollmentGraceDays`) — code-level catalog change, defaults
  preserve current behaviour (all sign-in unchanged until an admin opts in).
- No new append-only triggers — audit uses the existing hash-chained `AuditRecord` path (II/IX); the
  outbox table is reused from 003. `RecoveryCode` and `FederationFlow` are append-then-consume (no update
  beyond `usedAt`/`consumedAt`); a scheduled sweep deletes expired `FederationFlow` rows.
