# Contract — SSO login / JIT (`SsoCallbackController`)

Source: `apps/api/src/sso/sso-callback.controller.ts` + `dto/scim.dto.ts` (`ssoCallbackSchema`) + `sso-login.service.ts`.
Base: `@Controller('auth/sso')`, `@ApiTags('sso')`. The route is `@Public` (no session — the SENDER is authenticated by the HMAC-signed assertion via the `IdentityProviderPort`).

## Route

| Method | Path | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| POST | `/auth/sso/callback` | `@Public` (assertion-verified) | `ssoCallbackSchema` (Zod) | **200** the `/auth/signin` token-pair contract |

## Request (Zod `ssoCallbackSchema`)

```jsonc
{
  "assertion": { /* opaque provider blob — a record<string, unknown>, required */ },
  "connectionId": "<uuid>"   // OPTIONAL — IdP-initiated; else resolved by the verified email domain
}
```

The `assertion` is handed verbatim to the `IdentityProviderPort`. With the mock adapter it is the signable claims + signature: `{ issuer, email, groups: string[], externalId, issuedAt: epochSeconds, signature: hexHmacSha256 }` (signature over the canonical claims keyed by the connection's `verificationKeyRef`). The service does not interpret the blob — the port owns verification.

A body that fails the Zod schema (e.g. `assertion` missing/not an object) → **400 SSO_VALIDATION_FAILED**.

## Response (200 — the `/auth/signin` contract, `TokenPairResult`)

```jsonc
{
  "status": "ok",
  "accessToken": "<jwt>",
  "accessTokenExpiresIn": <seconds>,
  "refreshToken": "<token>",
  "account": { /* toPublicAccount(...) */ },
  "membership": { "organizationId": "<uuid>", "role": "<OrgRole>" }
}
```

`membership.role` is EXACTLY the group-mapped role (highest matched mapped role, clamped to the connection ceiling, never OWNER; unmapped → `defaultRole`). No new token purpose — the same session + access token a password sign-in mints.

## Flow (server-authoritative, one `$transaction`)

1. Resolve the candidate connection — explicit `connectionId`, else peek the raw email's domain to find the ENABLED connection by `boundDomain`. Non-ENABLED / none → **denied**.
2. Verify the assertion via the port against the connection's `idpConfig` + the `SSO_ASSERTION_MAX_SKEW_SEC` freshness window — `null` → **denied** (no side-effect).
3. Re-validate the VERIFIED email's domain `=== boundDomain` AND `DomainRestrictionService.isEmailAllowed` → mismatch/disallowed → **denied**.
4. `mapGroupsToRole(...)` (pure clamp).
5. In one tx: enforce single-active-org (an ACTIVE membership in a DIFFERENT org → denied `already_in_other_org`); an erased account → denied `account_erased`; find-or-create the `Account` (`emailVerifiedAt=now`, `passwordHash='sso-no-password'`); create/refresh the `Membership` at the mapped role (`ACTIVE`); upsert the `ScimUser` link on `(connection, externalId)`; append the append-only `SsoLoginEvent` (sha256 `assertionDigest`); `SessionService.createSession`; audit `sso.user_provisioned` + `sso.user_role_mapped` + `sso.login_succeeded`. After commit, `TokenService.signAccessToken`.

## Denials → 401 SSO_LOGIN_DENIED (audited `sso.login_denied`, PII-free reason code, NO account side-effect)

`no_enabled_connection` · `connection_misconfigured` · `assertion_unverified` (bad HMAC / stale / malformed / issuer mismatch) · `domain_mismatch` · `domain_not_allowed` · `account_erased` · `already_in_other_org`. The denial audit records the reason code only — never the asserted email or assertion body.
