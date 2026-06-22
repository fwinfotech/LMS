# Contract: Brand assets — logo upload + public serve (US1; FR-003/FR-004/FR-019/FR-021)

Conventions: [README.md](./README.md). Brand assets (the logo, plus future imagery)
are stored via `BrandAssetStoragePort` (encrypt-at-rest, org-namespaced key,
filesystem-fallback in dev/tests; S3-compatible AWS-Mumbai in prod). **Never committed**
to the repo. Upload is an authenticated `branding:manage` action; serving is public
(the join page is unauthenticated) but tenant-isolated by construction — the asset id
is opaque and maps to exactly one org (research R7).

---

## POST /orgs/:orgId/admin/branding/logo

Permission `branding:manage` (Owner/Admin; **mutating + privileged → MFA-gated**).
Uploads a logo asset. Validates type + size at the boundary (Article XVII), sanitizes
SVG (strip scripts/handlers/external entities — the asset is served to public pages),
stores the bytes, creates a `BrandAsset` row, and (by default) sets it as the org's
current `BrandingSettings.logoAssetId`.

**Request** — `multipart/form-data` with a single `file` part, OR a JSON body with a
base64 `bytes` + `contentType` (the file-upload convention in this codebase). Allowed
content types: `image/png`, `image/jpeg`, `image/svg+xml`, `image/webp`. Max size:
`BRAND_ASSET_MAX_SIZE_BYTES` (default 2 MiB).

**201**
```json
{
  "assetId": "…",
  "url": "/branding/assets/…",
  "contentType": "image/png",
  "sizeBytes": 18342,
  "kind": "LOGO"
}
```

**Audit** (FR-018, in-tx): `branding.logo.uploaded` — `targetType: "BrandAsset"`,
`targetId: <assetId>`, actor, content type, size, correlation id. When it replaces the
current logo, the accompanying `branding.settings.updated` records the logo change.

**Errors**: `400 VALIDATION_FAILED` (no file), `403 PERMISSION_DENIED` (incl. Auditor,
recorded), `403 MFA_ENROLLMENT_REQUIRED`, `404 NOT_FOUND` (foreign org),
`422 BRAND_ASSET_TYPE_NOT_ALLOWED` (type outside the allow-list — **existing branding
unchanged**), `422 BRAND_ASSET_TOO_LARGE` (over the size ceiling — **existing branding
unchanged**).

---

## GET /branding/assets/:assetId  *(public)*

`@Public()`. Streams the asset bytes. Resolves the asset **only via its own row →
owning org** (the asset id is opaque; no org id is accepted from the client). Returns
the decrypted bytes with the stored `Content-Type` and a cache header. Tenant isolation
is by construction (an asset id maps to exactly one org; a foreign/unknown id is
indistinguishably **404**, research R7).

**200** — the image bytes (`Content-Type` = the stored content type;
`Cache-Control: public, max-age=…`).

**Behavior on a missing/unreadable stored object** (edge case): the bytes are absent
or fail the GCM auth tag → the serve returns **404 NOT_FOUND**; the consuming surface
(join page, email shell) falls back to the safe default (no logo) rather than breaking,
and the condition is logged for operators (Article XIII).

**Errors**: `404 NOT_FOUND` (unknown/foreign asset id, or stored bytes absent). No 401
(public). No org parameter is accepted (cross-tenant access is unrepresentable).
