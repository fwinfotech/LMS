# Contract — SSO/SCIM admin config (`SsoConfigController`)

Source: `apps/api/src/sso/sso-config.controller.ts` + `apps/api/src/sso/dto/sso.dto.ts` + `sso-connections.service.ts`.
Base: `@Controller('orgs/:orgId/sso/connections')`, `@ApiTags('sso')`. Every route is `@OrgScoped()` (binds `:orgId` to the actor's ACTIVE membership; foreign org → **404**). Reads require `integration:read` (Owner/Admin/Auditor); writes require `integration:manage` (Owner/Admin, MFA-gated). A non-privileged member → **403** (`access.denied`).

## DTO shapes

`SsoIdpConfigDto` `{ issuer: string(1..512), verificationKeyRef: string(1..512) }` — non-secret; `verificationKeyRef` is a cert-fingerprint / JWKS-key-id reference, NEVER a secret in clear.

`CreateSsoConnectionDto` `{ protocol: "SAML"|"OIDC", boundDomain: string(3..253, lowercase domain pattern), defaultRole: OrgRole∖OWNER, idpConfig: SsoIdpConfigDto }`.
`UpdateSsoConnectionDto` `{ defaultRole?: OrgRole∖OWNER, idpConfig?: SsoIdpConfigDto }`.
`SetGroupMappingDto` `{ idpGroup: string(1..256), mappedRole: OrgRole∖OWNER }`.

`SsoConnectionDto` (response) `{ id, protocol, status:"ENABLED"|"DISABLED", boundDomain, defaultRole, idpConfig:{issuer,verificationKeyRef}, scimTokenIssued: boolean, createdAt: ISO }` — NEVER the SCIM secret/hash.
`SsoConnectionDetailDto` = `SsoConnectionDto` + `{ groupMappings: SsoGroupMappingDto[] }`.
`SsoGroupMappingDto` `{ id, idpGroup, mappedRole }`.
`IssuedScimTokenDto` `{ connectionId, token, scimBaseUrl }` — `token` shown ONCE.

`OrgRole∖OWNER` = the six roles minus OWNER (`JIT_MAPPABLE_ROLES`). Passing OWNER → **400 VALIDATION_FAILED** (class-validator `@IsIn`, plus the service `assertNotOwner` belt-and-suspenders).

## Routes

| Method | Path | Permission | Request body | Response | Key errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/orgs/{orgId}/sso/connections` | `integration:manage` | `CreateSsoConnectionDto` | **201** `SsoConnectionDto` | 400 (OWNER default / bad domain), 403, 404, **409 SSO_DOMAIN_ALREADY_BOUND** |
| GET | `/orgs/{orgId}/sso/connections` | `integration:read` | — | **200** `SsoConnectionDto[]` (desc by createdAt) | 403, 404 |
| GET | `/orgs/{orgId}/sso/connections/{id}` | `integration:read` | — | **200** `SsoConnectionDetailDto` | 403, 404 NOT_FOUND |
| PATCH | `/orgs/{orgId}/sso/connections/{id}` | `integration:manage` | `UpdateSsoConnectionDto` | **200** `SsoConnectionDto` | 400 (OWNER), 403, 404 |
| POST | `/orgs/{orgId}/sso/connections/{id}/disable` | `integration:manage` | — | **200** `SsoConnectionDto` (idempotent if already DISABLED) | 403, 404 |
| POST | `/orgs/{orgId}/sso/connections/{id}/scim-token` | `integration:manage` | — | **200** `IssuedScimTokenDto` (`token` shown once) | 403, 404 |
| PUT | `/orgs/{orgId}/sso/connections/{id}/mappings` | `integration:manage` | `SetGroupMappingDto` | **200** `SsoGroupMappingDto` (upsert) | 400 (OWNER), 403, 404 |
| DELETE | `/orgs/{orgId}/sso/connections/{id}/mappings/{idpGroup}` | `integration:manage` | — | **204** (idempotent — missing mapping is a no-op) | 403, 404 |

## Behavior notes

- **Create** runs in a `$transaction` (create row + audit `sso.connection_created`); a P2002 on the partial-unique `boundDomain` (ENABLED) → **409 SSO_DOMAIN_ALREADY_BOUND**. `boundDomain` is lowercased.
- **Update** only writes changed fields and records before/after in `sso.connection_updated` (the `idpConfig` audit `newValue` carries only the issuer, never the key ref).
- **Disable** sets `status=DISABLED` (releases the domain; JIT + SCIM then default-deny), audited `sso.connection_disabled`; idempotent.
- **scim-token** mints `vmk_<keyId>.<plaintext>`, stores `scimKeyId` + argon2id `scimSecretHash`, audits `sso.connection_updated` (`newValue.scimTokenIssued=true`); the plaintext is in the response ONCE.
- **Set mapping** upserts on `(connection, idpGroup)`, audited `sso.group_mapping_set`. **Delete mapping** is idempotent and audited `sso.group_mapping_set` with `deleted:true, mappedRole:null`.
