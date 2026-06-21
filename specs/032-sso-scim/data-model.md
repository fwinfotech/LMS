# Phase 1 — Data Model: Enterprise SSO + SCIM (032)

All changes are **additive** to `packages/database/prisma/schema.prisma` (migration `20260620145941_032_sso_scim`). **No existing model is altered** except `Organization`, which gains additive back-relations only (`ssoConnections`, `ssoGroupRoleMappings`, `scimUsers`, `ssoLoginEvents`). The feature OWNS four models — `SsoConnection`, `SsoGroupRoleMapping`, `ScimUser`, `SsoLoginEvent` — plus two enums (`SsoProtocol`, `SsoConnectionStatus`). Conventions match the existing schema: uuid PK `@default(uuid())`, `organizationId String` tenant column + `Organization` relation (`onDelete: Cascade`), `@@index([organizationId, …])`, `createdAt`/`updatedAt`, and the per-connection SCIM secret stored as a one-way **argon2id** hash (`scimSecretHash`) — never plaintext. It REUSES (never extends) feature 001's `Account`, `Membership`, and `Session` models through the JIT/deprovision transactions (no new column on them).

**Tenant scoping rule (Article VII):** every owned model carries `organizationId`. The `@OrgScoped` admin config plane reads/writes through the request-scoped `TenantPrismaService` (`tenantPrisma.tenant.ssoConnection.*` etc.); the `@Public` JIT-login and SCIM surfaces use the RAW `@Inject(PRISMA)` global client scoped by the **resolved-connection's** `organizationId` (the connection is resolved from the verified email domain or the SCIM bearer — never a client-asserted org), because `TenantPrismaService` is request-scoped and cannot bind on an unauthenticated public route.

**Secret-handling rule (Article XIII / FR-008):** the per-connection SCIM bearer is minted server-side (`mintSecret()` → `vmk_<keyId>.<plaintext>`), stored as the argon2id `scimSecretHash` (the 019 `credential-secret.ts` precedent), and shown **exactly once** at issue. The non-secret `idpConfig` (issuer + a verification-key *reference*, never a private key in clear) is stored as a `Json` column. No secret is ever logged (pino redaction) or placed in an audit record — the typed `sso-scim-events.ts` builders carry only ids / mapped role / a sha256 `assertionDigest`.

---

## 1. Enums (additive)

```prisma
/// The SSO protocol a connection speaks. SAML 2.0 or OIDC — both verified BEHIND the
/// IdentityProviderPort (mock HMAC tonight; live xml-dsig/JWKS is a flagged follow-up).
enum SsoProtocol {
  SAML
  OIDC
}

/// SsoConnection lifecycle. ENABLED authoritatively owns its boundDomain (a JIT login +
/// the SCIM surface both resolve from it); DISABLED RELEASES the domain (JIT + SCIM both
/// default-deny). The partial unique index (one ENABLED per boundDomain) keys off this.
enum SsoConnectionStatus {
  ENABLED
  DISABLED
}
```

The `defaultRole`/`mappedRole` columns reuse the EXISTING `OrgRole` enum (the six roles, feature 001) — no new role type. OWNER is never a legal JIT/mapping target (rejected at the DTO + service, clamped by the pure mapper).

---

## 2. `SsoConnection` — domain-bound SSO config (FR-001/FR-002; US3, US4)

```prisma
model SsoConnection {
  id                 String              @id @default(uuid())
  organizationId     String              // tenant boundary (Article VII)
  protocol           SsoProtocol
  status             SsoConnectionStatus @default(ENABLED)
  boundDomain        String              // lowercased email domain this connection authoritatively owns
  defaultRole        OrgRole             // the clamp FLOOR an unmapped group falls to (never OWNER)
  idpConfig          Json                // non-secret IdP metadata (issuer / verificationKeyRef) — never a secret in clear
  scimSecretHash     String?             // argon2id hash of the per-connection SCIM bearer — NEVER the plaintext
  scimKeyId          String?             @unique // public id embedded in the SCIM bearer (vmk_<keyId>)
  createdByAccountId String
  createdAt          DateTime            @default(now())
  updatedAt          DateTime            @updatedAt

  organization  Organization          @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  groupMappings SsoGroupRoleMapping[]
  scimUsers     ScimUser[]

  @@index([organizationId, status])
}
```

- **Role:** an org configures one SSO connection per email **domain** (typed SAML or OIDC). The `idpConfig` `Json` holds `{ issuer, verificationKeyRef }` only — the mock IdP uses `verificationKeyRef` as the HMAC key; a live adapter resolves the real cert/JWK from it. `defaultRole` is the clamp floor for an unmapped group.
- **One-ENABLED-per-domain invariant (FR-002):** a GLOBAL **partial unique index** on `boundDomain WHERE status = 'ENABLED'` (in `migrations-extra/append_only.sql` — Prisma cannot express a partial unique; the `CalendarConnection` one-CONNECTED precedent) guarantees a JIT login resolves EXACTLY ONE connection from the email domain. A second ENABLED connection on the same domain → `409 SSO_DOMAIN_ALREADY_BOUND` (P2002 caught). A DISABLED connection releases the domain.
- **SCIM bearer:** `scimKeyId` (the public `vmk_<keyId>` identifier, `@unique` for bearer lookup) + `scimSecretHash` (argon2id) are set when a token is issued/rotated, both nullable (a connection may have no SCIM token). `scimTokenIssued` in the view is `scimSecretHash !== null`.
- **No-OWNER-default invariant:** `defaultRole` is validated `∈ {the six roles} − OWNER` at the DTO + a service `assertNotOwner` guard.

---

## 3. `SsoGroupRoleMapping` — IdP-group → 6-role mapping (FR-003; US1)

```prisma
model SsoGroupRoleMapping {
  id              String   @id @default(uuid())
  organizationId  String   // tenant boundary (denormalized for org-scoped reads)
  ssoConnectionId String
  idpGroup        String   // the IdP group/role claim value
  mappedRole      OrgRole  // one of the six roles (NEVER OWNER via JIT)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  organization Organization  @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  connection   SsoConnection @relation(fields: [ssoConnectionId], references: [id], onDelete: Cascade)

  @@unique([ssoConnectionId, idpGroup]) // idempotent set (a duplicate insert → P2002 → update)
  @@index([organizationId, ssoConnectionId])
}
```

- **Role:** a per-connection table mapping an IdP group/role claim to one of the six org roles. The pure `role-mapper.ts` reads these to compute the JIT role: the **highest-privilege matched mapped role**, clamped to the connection ceiling (`defaultRole ∪ mappings`), **never OWNER**; an unmapped group falls to `defaultRole`.
- **Idempotency (FR-005-style):** `@@unique([ssoConnectionId, idpGroup])` makes `setGroupMapping` an upsert (re-set updates the mapped role). Delete is idempotent (a missing mapping is a no-op).
- **No-OWNER invariant (belt-and-suspenders):** OWNER is rejected at the DTO (`JIT_MAPPABLE_ROLES` excludes it → `400`) AND at the service `assertNotOwner` AND clamped by `mapGroupsToRole` (a stored OWNER mapping is treated as unmapped → floors to default; can never raise the ceiling).

---

## 4. `ScimUser` — SCIM-provisioned user, keyed by externalId (FR-005/FR-006; US2, US5)

```prisma
model ScimUser {
  id              String   @id @default(uuid())
  organizationId  String   // tenant boundary (Article VII)
  ssoConnectionId String
  externalId      String   // the IdP's stable provisioning key (the idempotency natural key)
  accountId       String?  // linked on JIT (find-or-create Account)
  membershipId    String?  // the membership the JIT provisioned (revoked on deprovision)
  active          Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  organization Organization  @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  connection   SsoConnection @relation(fields: [ssoConnectionId], references: [id], onDelete: Cascade)

  @@unique([ssoConnectionId, externalId]) // SCIM idempotency natural key (FR-005)
  @@index([organizationId, ssoConnectionId])
  @@index([accountId])
}
```

- **Role:** the bridge between the IdP's stable subject identifier (`externalId`) and VideoMeet's `Account`/`Membership`. Created/linked on a JIT login (the login upserts it) AND on an inbound SCIM `POST/PUT`. `accountId`/`membershipId` are nullable (a SCIM create binds them in the same tx; both can in principle be unlinked, so the deprovision falls back to a `(accountId, organizationId, status=ACTIVE)` lookup when `membershipId` is null).
- **Idempotency invariant (FR-005):** `@@unique([ssoConnectionId, externalId])` is the SCIM natural key — a re-POST of the same `externalId` returns the existing record (`200`, P2002 caught), never a duplicate `Membership`. A repeated JIT login upserts this row rather than duplicating.
- **Deprovision invariant (FR-006):** `active = false` / DELETE / `PATCH active=false` sets `active = false` AND revokes the linked `Membership` (`status = REVOKED`, `revokedAt = now`) AND `SessionService.revokeAllForAccount(accountId, 'membership_revoked')` — **all in ONE `$transaction`** — so the user's live access token is rejected on the next request (DB-authoritative). A re-deprovision is a benign no-op.
- **SCIM scope note:** a SCIM create binds the membership at the connection's `defaultRole` FLOOR — SCIM carries no group claim, so the mapped-from-group role is governed by the SSO login; SCIM only manages lifecycle/state.

---

## 5. `SsoLoginEvent` — append-only per-login evidence (FR-008; US1)

```prisma
model SsoLoginEvent {
  id              String   @id @default(uuid())
  organizationId  String   // tenant boundary (Article VII)
  ssoConnectionId String
  accountId       String   // the JIT-resolved account
  mappedRole      OrgRole  // the role the login provisioned/refreshed
  assertionDigest String   // sha256 of the verified assertion blob — NEVER the assertion body
  occurredAt      DateTime @default(now())

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, ssoConnectionId, occurredAt])
  @@index([accountId])
  @@map("sso_login_event") // MUST match the append-only trigger's unquoted identifier
}
```

- **Role:** the tamper-evident per-login evidence ledger, written inside the JIT `$transaction`. Records the FACTS of a JIT login (org / connection / account / mapped role + a sha256 `assertionDigest`) — **NEVER** the assertion body or the asserted email.
- **APPEND-ONLY (Article XIV):** `@@map("sso_login_event")` binds the physical lowercase table to the DB trigger. `migrations-extra/append_only.sql` installs `sso_login_event_no_update` + `sso_login_event_no_delete` (`BEFORE UPDATE`/`BEFORE DELETE` → the shared `audit_append_only()` RAISE; the `audit_event` / `consent_record` / `crisis_event` precedent). Any UPDATE/DELETE is refused at the DB level.
- **PII-free by construction:** the only subject reference is `accountId` (an internal id) + the sha256 `assertionDigest`. The e2e suite asserts `JSON.stringify(ledger)` does not include the asserted email and `assertionDigest.length === 64`.

---

## 6. `Organization` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  ssoConnections       SsoConnection[]
  ssoGroupRoleMappings SsoGroupRoleMapping[]
  scimUsers            ScimUser[]
  ssoLoginEvents       SsoLoginEvent[]
}
```

No other existing model is touched. `Account`, `Membership`, and `Session` are consumed by the JIT/deprovision transactions (find-or-create Account, create/refresh/revoke Membership, `revokeAllForAccount`) WITHOUT a new column or back-relation to SSO — the `ScimUser.accountId`/`membershipId` references hold the link.

---

## 7. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620145941_032_sso_scim/migration.sql` adding the four models + two enums + the `Organization` back-relations.
- TWO non-declarative constraints in `prisma/migrations-extra/append_only.sql` (pasted into the migration tail, Article XVI — see lines 610–639):
  1. The GLOBAL **partial unique index** `SsoConnection_bound_domain_enabled_key` ON `"SsoConnection"("boundDomain") WHERE "status" = 'ENABLED'` — one ENABLED connection per domain (FR-002).
  2. The `sso_login_event` **append-only triggers** (`_no_update` / `_no_delete` → `audit_append_only()`), guarded by `to_regclass('public.sso_login_event')` so it is a no-op until the table exists.
- The shared `SSO_SCIM_ACTIONS` (12 actions) is registered in `AuditRecorder.KNOWN_ACTIONS` — an unregistered `sso.*`/`scim.*` emit throws "Unknown audit action".
- Env additions (`apps/api/src/config/env.ts`): `SCIM_PROVISIONING_ENABLED` (default false — gates the whole SCIM surface) and `SSO_ASSERTION_MAX_SKEW_SEC` (the assertion freshness window).
- After the schema change: regenerate the client (`postinstall`), then regenerate + commit the API contract (`pnpm --filter @repo/api-client generate`).
