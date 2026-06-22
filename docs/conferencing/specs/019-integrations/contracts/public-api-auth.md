# Contract — Public API machine auth (FR-001…FR-005; US1, US6)

The public API **is** the existing OpenAPI 3.1 contract (Article XI). This file specifies the two machine-authentication paths added to that one document and how they resolve to the SAME RBAC + entitlements (no privilege escalation, no separate path) plus rate limiting.

## Security schemes (declared on the existing OpenAPI document)

Two schemes added via `DocumentBuilder` so they appear on the published contract:

```yaml
securitySchemes:
  ApiKey:
    type: http
    scheme: bearer        # Authorization: Bearer vmk_<keyId>.<secret>
    description: An organization-issued API key. Maps to a role/permission subset.
  OAuth2ClientCredentials:
    type: oauth2
    flows:
      clientCredentials:
        tokenUrl: /oauth/token
        scopes: {}        # scope is the credential's mapped role/permission subset, not OAuth scopes
```

Every existing app endpoint accepts either scheme in addition to the session bearer. A call with no/invalid credential → **401**.

## OAuth token exchange

### `POST /oauth/token` — `@Public()` (client-credentials grant)

The OAuth path for OAuth-native integrators. API-key integrators skip this and present the key directly.

**Request** (`application/x-www-form-urlencoded`, the OAuth standard; Zod-validated):

| Field | Type | Notes |
| --- | --- | --- |
| `grant_type` | `'client_credentials'` | Only this grant supported |
| `client_id` | string | The `MachineCredential.keyId` of an `OAUTH_CLIENT` |
| `client_secret` | string | Verified against `secretHash` (argon2id) |

**Response 200** (`OAuthTokenDto`):

```jsonc
{
  "access_token": "<short-lived JWT, audience=public-api>",
  "token_type": "Bearer",
  "expires_in": 900            // OAUTH_TOKEN_TTL_SEC
}
```

The JWT (minted by the existing `TokenService`/jose) carries `credentialId`, `organizationId`, `mappedRole`. **Errors:** invalid client → **401 INVALID_TOKEN**; revoked/expired client → **401 CREDENTIAL_REVOKED**/`CREDENTIAL_EXPIRED`; bad grant_type/body → **400 VALIDATION_FAILED**. The secret never appears in logs or the response after issue.

## Authorization model (R4/R5) — how a machine call is authorized

1. **Authenticate (new `MachineAuthGuard`, runs in the chain with `AuthGuard`):** an API key (`vmk_<keyId>.<secret>`) is looked up by `keyId` and the secret verified against `secretHash`; an OAuth JWT is verified and the credential loaded. A non-`ACTIVE` credential (REVOKED/ROTATED/EXPIRED) → **401** (default-deny). On success the guard sets `request.actor` with a synthetic membership `{ organizationId: credential.organizationId, role: credential.mappedRole, type: 'MACHINE' }` and stamps `lastUsedAt`.
2. **Authorize (UNCHANGED `PermissionsGuard`):** the route's `@RequirePermission` is checked against `ROLE_PERMISSIONS[mappedRole]` exactly as for a human of that role. If the credential has a non-empty `permissionSubset`, the attempted permission must ALSO be in the subset (a further narrowing). `@OrgScoped` binds `{orgId}` to the credential's org (a foreign org → 404).
3. **Entitlements (UNCHANGED `EntitlementService`):** entitlement-gated operations call the same check the app uses; an operation outside the org's entitlements → denied identically.

**Acceptance (US1):**
- A permitted operation within the mapping + entitlements → **same authorization outcome as the app gives that role** (200/201/…).
- An operation outside the mapped permission/subset → **403 PERMISSION_DENIED** (no API-only escalation; recorded `access.denied`/`integration.access_denied`).
- A cross-org access attempt → **404 NOT_FOUND** (tenant isolation).
- An operation outside the org's entitlements → denied by the same entitlement check.
- A revoked/expired credential → **401** on every call (default-deny, recorded).
- The credential maps to the six-role matrix only — an `AUDITOR` credential can perform no mutating call (the matrix invariant).

## Rate limiting (R6; FR-005, SC-010)

A `RateLimitGuard` (after auth) applies a token bucket keyed by `credentialId` (fallback org), sized by the org's plan entitlement (`apiRateLimitPerMinute`, a new optional entitlement limit with a safe-permissive default).

- Over-limit → **429 RATE_LIMIT_EXCEEDED**, typed body `{ code, message, retryAfterSeconds, limit }` + `Retry-After` header (never an opaque 5xx).
- Within-limit → pass. The limit respects the entitlement-derived allowance (a higher plan → a higher bucket).

## OpenAPI shape (illustrative DTOs)

```ts
class OAuthTokenDto {
  @ApiProperty({ type: String }) access_token!: string;
  @ApiProperty({ type: String, example: 'Bearer' }) token_type!: string;
  @ApiProperty({ type: Number, example: 900 }) expires_in!: number;
}

class RateLimitErrorDto {        // the 429 body shape
  @ApiProperty({ type: String, example: 'RATE_LIMIT_EXCEEDED' }) code!: string;
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty({ type: Number }) retryAfterSeconds!: number;
  @ApiProperty({ type: Number }) limit!: number;
}
```
