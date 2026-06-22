# Contract — SCIM 2.0 Users (`ScimController`)

Source: `apps/api/src/sso/scim.controller.ts` + `dto/scim.dto.ts` + `scim-auth.service.ts` + `scim-provisioning.service.ts`.
Base: `@Controller('scim/v2/Users')`, `@ApiExcludeController()` (an EXTERNAL IdP/HR consumer — the SCIM RFCs 7643/7644 are the contract; deliberately omitted from the OpenAPI doc). Every route is `@Public`. Gated by `SCIM_PROVISIONING_ENABLED` (default false → every call **401**).

## Authentication (`ScimAuthService.resolveConnection`)

`Authorization: Bearer vmk_<keyId>.<plaintext>`. Resolved by `scimKeyId`, requires `status=ENABLED` + a non-null `scimSecretHash`, then constant-time argon2id `verifySecret`. The resolved connection scopes EVERY read/write to its org (a bearer for org A can never touch org B). A bad/missing bearer, non-ENABLED connection, or provisioning-disabled → **401 SCIM_UNAUTHORIZED** + an audited `scim.request_rejected` (PII-free reason: `scim_provisioning_disabled` / `invalid_bearer` / `malformed_payload` / `malformed_patch`).

## Payloads (Zod, validated BEFORE any logic)

`scimUserSchema` (POST/PUT) `{ schemas?, externalId?: string, userName: string, name?, displayName?, emails?: [{value:email, primary?, type?}], active?: boolean }`. The provisioning key is `externalId ?? userName`; the email is the primary email `?? userName` (must contain `@`, else **400 SCIM_VALIDATION_FAILED**).
`scimPatchSchema` (PATCH) `{ schemas?, Operations: [{ op:"add"|"replace"|"remove", path?, value? }] (min 1) }`. `activeFromPatch` extracts the desired `active` flag (supports `{path:"active",value:false}` and `{value:{active:false}}`).

SCIM User view (response body) `{ schemas:["urn:ietf:params:scim:schemas:core:2.0:User"], id, externalId, active, meta:{resourceType:"User"} }`.

## Routes

| Method | Path | Body | Success | Behavior |
| --- | --- | --- | --- | --- |
| POST | `/scim/v2/Users` | `scimUserSchema` | **201** (new) / **200** (existing) | Provision — idempotent on `(connection, externalId)`. Binds Account + Membership at the connection's `defaultRole` FLOOR. Audited `scim.user_provisioned`. |
| PATCH | `/scim/v2/Users/{id}` | `scimPatchSchema` | **200** | `active=false` → **deprovision**; `active=true` on an inactive user → re-activate the flag (`scim.user_updated`); otherwise a no-op view. |
| PUT | `/scim/v2/Users/{id}` | `scimUserSchema` | **200** | Replace; `active=false` → deprovision; else the current view. |
| DELETE | `/scim/v2/Users/{id}` | — | **204** | Deprovision (immediate revoke). |

A user id not in the bearer's connection scope → **404 SCIM_USER_NOT_FOUND** (tenant isolation). A malformed body → **400 SCIM_VALIDATION_FAILED**.

## Deprovision (FR-006 / SC-002 — the immediate-revoke invariant)

`active=false` / DELETE runs ONE `$transaction`: `ScimUser.active=false` + (when an account is linked) the `Membership` → `REVOKED` (`revokedAt=now`) + `SessionService.revokeAllForAccount(accountId, 'membership_revoked', cid, {}, tx)`. Audited `scim.user_deprovisioned` with `membershipRevoked` + `sessionsRevoked` counts. The user's live access token is rejected on the next request (DB-authoritative). Idempotent — a re-deprovision is a benign no-op.

## Idempotency

`ScimUser @@unique([ssoConnectionId, externalId])` is the natural key: a re-POST returns the existing user (**200**), never a second `Membership`; a concurrent-create race is caught (P2002 → return the winning row).
