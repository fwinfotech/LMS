# Contract — Machine credentials (FR-006…FR-010; US4)

Owner/Admin management of the org's machine access. All routes `@OrgScoped()`; reads need `integration:read` (Owner/Admin/Auditor), writes need `integration:manage` (Owner/Admin, MFA-gated). Every write audits in-tx; **no secret is ever stored in plaintext, returned twice, logged, or audited**.

Base path: `/orgs/{orgId}/integrations/credentials`

## `POST /orgs/{orgId}/integrations/credentials` — issue (`integration:manage`)

**Request** (`IssueCredentialDto`):

| Field | Type | Rules |
| --- | --- | --- |
| `kind` | `'API_KEY' \| 'OAUTH_CLIENT'` | required |
| `label` | string (1–100) | required; human label |
| `mappedRole` | `OrgRole` | required; one of the six. Must be ≤ issuer authority + org entitlements |
| `permissionSubset` | `Permission[]` | optional; each ∈ `ROLE_PERMISSIONS[mappedRole]`; empty = full role |
| `expiresAt` | ISO datetime | optional |

**Response 201** (`IssuedCredentialDto`) — the plaintext secret is shown **exactly once**:

```jsonc
{
  "id": "uuid",
  "keyId": "vmk_ab12…",                  // public identifier
  "kind": "API_KEY",
  "label": "Scheduling bot",
  "mappedRole": "HOST",
  "permissionSubset": ["meeting:create", "meeting:read"],
  "status": "ACTIVE",
  "secret": "vmk_ab12….<plaintext>",     // SHOWN ONCE — never returned again, never logged
  "expiresAt": null,
  "createdAt": "2026-06-14T…"
}
```

**Errors:** scope broader than issuer authority or org entitlements → **403 INTEGRATION_SCOPE_EXCEEDS_ISSUER** (no escalation at issue, C5); `permissionSubset` member not in the mapped role → **400 VALIDATION_FAILED**; non-Owner/Admin → **403 PERMISSION_DENIED**; Owner/Admin without MFA → **403 MFA_ENROLLMENT_REQUIRED**. Audited `integration.credential_issued` (actor, credentialId, kind, mappedRole, subset — **no secret**).

## `GET /orgs/{orgId}/integrations/credentials` — list (`integration:read`)

**Response 200** (`CredentialListDto`): array of `CredentialItemDto` (`id, keyId, kind, label, mappedRole, permissionSubset, status, lastUsedAt, expiresAt, createdAt`) — **never** the secret/hash. Org-scoped; cursor-paginated (the existing pagination helper). The Auditor can read but not write.

## `POST /orgs/{orgId}/integrations/credentials/{id}/rotate` — rotate (`integration:manage`)

Mints a new secret + `keyId` for the credential; the old secret stops working immediately (the prior row → `ROTATED`). **Response 200** (`IssuedCredentialDto`, the new plaintext shown once). Audited `integration.credential_rotated`. Rotating a non-`ACTIVE` credential → **409** (invalid transition). The old secret is refused on the next call (`401 CREDENTIAL_EXPIRED`).

## `POST /orgs/{orgId}/integrations/credentials/{id}/revoke` — revoke (`integration:manage`)

Sets `status=REVOKED`, `revokedAt=now`. **Response 200** (`CredentialItemDto`). Immediately default-deny on every subsequent call (`401 CREDENTIAL_REVOKED`). Audited `integration.credential_revoked`. Revoking an already-revoked credential → idempotent 200 (no-op) or **409** if a strict transition is desired; the implementation uses idempotent 200.

## `PATCH /orgs/{orgId}/integrations/credentials/{id}/scope` — set scope (`integration:manage`)

Narrows `mappedRole`/`permissionSubset` (never broadens beyond issuer authority/entitlements). **Response 200** (`CredentialItemDto`). Over-scope → **403 INTEGRATION_SCOPE_EXCEEDS_ISSUER**. Audited `integration.credential_scope_set` (before/after scope, no secret).

## Authorization matrix (negative tests, SC-012)

| Actor | issue/rotate/revoke/scope | list/read |
| --- | --- | --- |
| Owner (MFA) | ✅ | ✅ |
| Admin (MFA) | ✅ (≤ own authority) | ✅ |
| Auditor | ❌ 403 (recorded) | ✅ |
| Host/Assistant/Participant | ❌ 403 | ❌ 403 |
| Cross-org actor | ❌ 404 | ❌ 404 |
