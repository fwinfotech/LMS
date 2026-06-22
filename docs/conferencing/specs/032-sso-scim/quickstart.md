# Quickstart: Enterprise SSO + SCIM (032)

How to exercise feature 032 locally. There is **no live IdP**: SAML/OIDC verification sits behind the `IdentityProviderPort`, filled tonight by `MockSamlOidcAdapter` (HMAC over a canonical JSON assertion blob — no network, no xml-dsig, no JWKS). References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies. All routes below are the REAL controller routes (`apps/api/src/sso/*.controller.ts`).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- From repo root: `pnpm install` (regenerates the Prisma client).
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 032_sso_scim
```
Adds `SsoConnection`, `SsoGroupRoleMapping`, `ScimUser`, `SsoLoginEvent` + the `SsoProtocol`/`SsoConnectionStatus` enums + the `Organization` back-relations, plus (in the migration tail / `migrations-extra/append_only.sql`) the partial unique index `SsoConnection_bound_domain_enabled_key` (one ENABLED connection per `boundDomain`) and the `sso_login_event` append-only triggers. Verify the change is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Configure env

Add to `apps/api/.env` (safe dev defaults):
```
SCIM_PROVISIONING_ENABLED=true          # gates the whole /scim/v2/* surface (default false → all SCIM calls 401)
SSO_ASSERTION_MAX_SKEW_SEC=300          # the assertion freshness window
```

## 3. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The SSO config endpoints publish to the OpenAPI doc; the SCIM controller is `@ApiExcludeController()` (external consumer — the SCIM RFC is its contract). Commit `packages/api-client/src/schema.ts`.

## 4. Configure a domain-bound SSO connection (US4)

Auth: Owner/Admin (MFA-enrolled), permission `integration:manage`. Base path `/orgs/{orgId}/sso/connections`.

1. First add the org domain so `DomainRestrictionService.isEmailAllowed` passes:
   `POST /orgs/{orgId}/domains` `{ domain: "clinic.example" }` (feature 001).
2. Create the connection: `POST /orgs/{orgId}/sso/connections`
   `{ protocol: "SAML", boundDomain: "clinic.example", defaultRole: "PARTICIPANT", idpConfig: { issuer: "https://idp.acme.example/saml", verificationKeyRef: "mock-cert-fingerprint-abc123" } }`
   → `201` `SsoConnectionDto` (`{ id, protocol, status:"ENABLED", boundDomain, defaultRole, idpConfig, scimTokenIssued:false, createdAt }`). Note: `defaultRole: "OWNER"` → `400 VALIDATION_FAILED` (OWNER is never a JIT target).
3. Map an IdP group → role: `PUT /orgs/{orgId}/sso/connections/{id}/mappings`
   `{ idpGroup: "clinicians", mappedRole: "HOST" }` → `200` `SsoGroupMappingDto`. Idempotent (re-set updates the role). `mappedRole: "OWNER"` → `400`.
4. Issue the SCIM bearer: `POST /orgs/{orgId}/sso/connections/{id}/scim-token`
   → `200` `IssuedScimTokenDto` (`{ connectionId, token, scimBaseUrl:"/scim/v2" }`). The `token` is shown **once** — only the argon2id hash is stored.
5. Read: `GET /orgs/{orgId}/sso/connections` (list) / `GET …/{id}` (`SsoConnectionDetailDto` with `groupMappings`) — `integration:read` (Owner/Admin + Auditor).

**Guard cases:** a non-privileged member (e.g. PARTICIPANT) calling `POST …/connections` → **403** (recorded `access.denied`). A foreign `orgId` → **404** (tenant guard). A second ENABLED connection on the same `boundDomain` → **409 SSO_DOMAIN_ALREADY_BOUND**.

## 5. SSO login (JIT) maps to exactly the mapped role (US1)

Auth: `@Public`. Route `POST /auth/sso/callback`.

1. Build a signed assertion (the mock IdP / a test uses `signAssertion(claims, verificationKeyRef)` from `mock-saml-oidc.adapter.ts`): claims `{ issuer, email:"dr.who@clinic.example", groups:["clinicians"], externalId:"ext-host-1", issuedAt:<epoch s> }`, then `signature = HMAC-SHA256` over the canonical claims keyed by `verificationKeyRef`.
2. `POST /auth/sso/callback` `{ assertion: { …claims, signature }, connectionId?: <uuid> }` (`connectionId` optional — IdP-initiated; otherwise the org is resolved by the verified email domain).
3. → `200` the **`/auth/signin` contract**: `{ status:"ok", accessToken, accessTokenExpiresIn, refreshToken, account, membership:{ organizationId, role } }`. The `membership.role` is **exactly HOST** (the mapped role); the `Account` is created with `emailVerifiedAt` set (IdP-vouched) and `Membership` is `ACTIVE`.

**Negative / guard cases:**
- **AS1 (floor):** `groups:["unmapped-group"]` → membership at `defaultRole` (PARTICIPANT) — never higher.
- **AS2 (no OWNER):** even a group named `executives` mapped to nothing → PARTICIPANT, never OWNER.
- **US3 (domain binding):** an email whose domain ≠ `boundDomain` → no ENABLED connection resolves → **401 SSO_LOGIN_DENIED**, and **no account is created**.
- **Forged assertion:** signing with the wrong `verificationKeyRef` (HMAC mismatch) → **401 SSO_LOGIN_DENIED**, no account side-effect.
- **Single-active-org:** an account already ACTIVE in another org → **401 SSO_LOGIN_DENIED** (`already_in_other_org`).
- **Disabled connection / stale `issuedAt` (outside the skew window) / bad payload shape** → denied (`400 SSO_VALIDATION_FAILED` for a malformed callback body; `401 SSO_LOGIN_DENIED` for a verification/domain refusal).

## 6. SCIM 2.0 provisioning + idempotency (US5)

Auth: `@Public` + the per-connection bearer (`Authorization: Bearer <token from step 4.4>`). Requires `SCIM_PROVISIONING_ENABLED=true`. Base path `/scim/v2/Users`.

1. `POST /scim/v2/Users` `{ userName:"carol@clinic.example", externalId:"ext-scim-1", active:true }`
   → `201` the SCIM User view (`{ schemas, id, externalId, active, meta }`). Binds an Account + a Membership at the connection's `defaultRole` FLOOR (SCIM carries no group claim).
2. Re-POST the same `externalId` → **`200`** the existing user (no duplicate membership) — idempotent on `(connection, externalId)`.
3. `PUT /scim/v2/Users/{id}` (replace) / `PATCH /scim/v2/Users/{id}` (RFC 7644 `Operations`, e.g. `{ op:"replace", path:"active", value:false }`).

## 7. HR offboarding deprovision is immediate (US2 / SC-002)

1. A SCIM user logs in via SSO and holds a live `accessToken` (step 5).
2. HR offboards: `PATCH /scim/v2/Users/{scimUserId}` `{ Operations:[{ op:"replace", path:"active", value:false }] }` (or `DELETE /scim/v2/Users/{scimUserId}` → `204`).
3. In ONE transaction: `ScimUser.active=false` + the `Membership` is `REVOKED` + `revokeAllForAccount('membership_revoked')` revokes every session.
4. The user's previously-live `accessToken` is now **401** on the next authenticated request (DB-authoritative).

## 8. Tenant isolation (US3 / SC-003)

1. Provision a user in org B with B's bearer → `201`.
2. Try to `PATCH` org B's SCIM user with **org A's** bearer → **404** (the row isn't in A's connection scope; B's user stays active).
3. A garbage bearer (`Bearer vmk_deadbeef.notarealsecret`) → **401 SCIM_UNAUTHORIZED** (audited `scim.request_rejected`).

## 9. Audit completeness + PII-free (SC-004)

Every config write / login / provision / deprovision / denial emits an `sso.*` / `scim.*` event through the unchanged `AuditRecorder` in the state-change transaction. No payload contains the asserted email, the assertion signature, or the SCIM bearer — `sso.login_succeeded` carries only the sha256 `assertionDigest`. The append-only `SsoLoginEvent` ledger records the digest (64-char sha256), never the body.

## 10. Run the targeted invariant suite + gates

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm --filter @repo/api test apps/api/src/sso/role-mapper.spec.ts   # the pure no-broadening mapper
pnpm --filter @repo/api test apps/api/test/sso-scim.e2e.spec.ts     # the loud invariant suite
pnpm gate                                                            # typecheck && lint && test && build && gate:security
```
The e2e suite (`sso-scim.e2e.spec.ts`) proves: JIT maps to EXACTLY the mapped role; unmapped → floor; OWNER refused; domain binding; forged assertion refused; idempotency; SCIM deprovision kills membership + all sessions immediately; tenant isolation; default-deny config; one-ENABLED-per-domain 409; audit PII-free.
