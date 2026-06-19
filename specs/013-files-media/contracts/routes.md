# Contracts: Files & Media REST routes

**Feature ID:** `013-files-media`
**Base:** all routes under `/v1`, served by `MediaController` (`@Controller({ path: 'media', version: '1' })`).
**Auth:** every route requires a bearer token (`JwtAuthGuard`); the principal supplies `tenantId` +
`accountId`. OpenAPI 3.1 via `@nestjs/swagger`; `@repo/api-client` regenerable.

> Bytes never traverse the API (§16 / FR-002): uploads PUT directly to the signed storage URL and
> downloads GET directly from the signed CDN URL. The API only issues/validates and resolves state.

---

## POST /v1/media/uploads
Register an upload intent and receive a signed direct-to-storage URL. The asset starts `pending`.

- **Status:** `201 Created`
- **Rate limit:** 60 requests / 60s.
- **Body** (`RegisterUploadDto`):
  - `filename` (string, 1..255, required)
  - `contentType` (string, ≤100, required) — must be in the allow-list
  - `sizeBytes` (int, 1..2_000_000_000, required) — must be ≤ per-type max
  - `intentKey` (string, ≤200, optional) — idempotency key; re-registering the same intent reuses the asset
- **Response:** `{ assetId, storageKey, uploadUrl, fields, state }`
- **Errors:**
  - `422` validation — type not in allow-list, or size out of range for the type (`ValidationFailedError`).

## POST /v1/media/:id/complete
Signal the direct upload finished. The API verifies content type, runs the safety scan, and resolves the
asset to its terminal state (available or quarantined; transient scan error keeps it scanning).

- **Status:** `200 OK`
- **Response** (`AssetView`): `{ id, filename, declaredType, actualType, sizeBytes, state, scanResult }`
- **Errors:**
  - `403` not owner / not in tenant (`MediaNotOwnerError`).
  - `404` asset not found in tenant (`MediaNotFoundError`).

## GET /v1/media/:id
Fetch an asset's state + metadata.

- **Status:** `200 OK`
- **Response** (`AssetView`): `{ id, filename, declaredType, actualType, sizeBytes, state, scanResult }`
- **Errors:** `403` not owner, `404` not found.

## GET /v1/media/:id/download
Issue a short-lived signed delivery (CDN) link for an **available** asset. Records an audit entry.

- **Status:** `200 OK`
- **Response** (`SignedDownload`): `{ url, expiresAt }` — TTL 15 minutes (`DOWNLOAD_TTL_S = 900`).
- **Errors:**
  - `409` not deliverable — asset is pending/scanning/quarantined/deleted
    (`MediaNotDeliverableError` → InvalidStateTransitionError).
  - `403` not owner, `404` not found.

## DELETE /v1/media/:id
Soft-delete an asset; it is no longer delivered.

- **Status:** `204 No Content`
- **Errors:** `403` not owner, `404` not found.

---

## Typed error summary
| Status | Code / class | When |
|---|---|---|
| 403 | `MediaNotOwnerError` (ForbiddenError) | actor is not the owner / wrong tenant |
| 404 | `MediaNotFoundError` (NotFoundError) | asset id not present in the actor's tenant |
| 409 | `MediaNotDeliverableError` (InvalidStateTransitionError) | download requested for a non-available asset |
| 422 | `ValidationFailedError` | disallowed content type or out-of-range size at register |

## Not in this slice (deferred)
- Provider scan-callback route (scan runs inline in `complete`).
- Header-based `Idempotency-Key` (idempotency is via the `intentKey` body field).
- Derived-asset / thumbnail endpoints.
