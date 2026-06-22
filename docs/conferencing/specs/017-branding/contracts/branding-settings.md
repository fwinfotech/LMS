# Contract: Branding settings (US1/US2/US3/US5; FR-001/FR-002/FR-005/FR-014/FR-015/FR-018)

Conventions: [README.md](./README.md). The org's single branding record — palette,
room-name pattern, email branding, join-page config, starter theme, and the
`whiteLabel` intent. Reads return the saved settings **plus** the server-derived
applied theme (the accessibility-safe tokens) and the effective white-label state.
Writes upsert + audit in-tx and gate `whiteLabel` by the 015 entitlement.

---

## GET /orgs/:orgId/admin/branding

Permission `branding:read` (Owner, Admin, Auditor). Returns the org's branding — the
saved row, or the **safe default** when none has been saved (so the editor is never
empty / the surface always has a baseline, FR-017).

**200**
```json
{
  "source": "ORG",
  "logo": { "assetId": "…", "url": "/branding/assets/…", "contentType": "image/png" },
  "palette": { "primary": "#1f5fbf", "accent": "#0a7c5a", "surface": "#ffffff" },
  "roomNamePattern": "{{orgName}} — {{meetingTitle}}",
  "emailBranding": { "brandName": "Acme Clinic", "footerText": "…", "useThemeColors": true },
  "joinPageConfig": { "headline": "Welcome", "showLogo": true },
  "starterTheme": "CLINIC",
  "whiteLabel": false,
  "effectiveWhiteLabel": false,
  "appliedTheme": {
    "tokens": { "primary": "#1f5fbf", "onPrimary": "#ffffff", "surface": "#ffffff", "onSurface": "#1a1a1a", "accent": "#0a7c5a", "onAccent": "#ffffff", "focus": "#1f5fbf" },
    "adjustments": []
  },
  "version": 3,
  "updatedByAccountId": "…",
  "updatedAt": "2026-06-13T10:00:00.000Z"
}
```
- `source` ∈ `DEFAULT` (no row yet) | `ORG` (a saved row).
- `appliedTheme.tokens` are the **AA-validated** CSS-variable values the frontend
  applies; `adjustments` lists any color the engine clamped (empty when the palette
  was AA as chosen) — the editor shows these (FR-006/FR-013).
- `effectiveWhiteLabel = whiteLabel && isEntitled(org,'branding.whiteLabel')`,
  recomputed here (server-authoritative, FR-022 / US5-AS3).
- Tenant-scoped (read through the tenant client; foreign org → 404).

**Errors**: `403 PERMISSION_DENIED` (recorded `access.denied`), `404 NOT_FOUND`
(foreign org).

---

## PUT /orgs/:orgId/admin/branding

Permission `branding:manage` (Owner/Admin; **mutating + privileged → MFA-gated**).
Upserts the branding settings (creates the row on first save; last **validated** write
wins; `version` bumps). Logo upload is a separate route ([branding-assets.md](./branding-assets.md));
this route may set `logoAssetId` to an already-uploaded asset or `null`.

**Request body** (whitelist-validated; all fields optional — partial upsert merges)
```json
{
  "logoAssetId": "…",
  "palette": { "primary": "#1f5fbf", "accent": "#0a7c5a", "surface": "#ffffff" },
  "roomNamePattern": "{{orgName}} — {{meetingTitle}}",
  "emailBranding": { "brandName": "Acme Clinic", "footerText": "…", "useThemeColors": true },
  "joinPageConfig": { "headline": "Welcome", "showLogo": true },
  "starterTheme": "CLINIC",
  "whiteLabel": true
}
```
- `palette.*`: valid sRGB hex strings. On save the server runs `deriveAppliedTheme`;
  if every required pair is AA-derivable the row is saved and `adjustments` returned
  (the brand intent is stored as-chosen; the applied tokens are derived). If a required
  pair has **no** AA derivation → **422 BRANDING_PALETTE_UNSAFE** (nothing saved).
- `roomNamePattern`: when present, non-empty + only known tokens (`{{orgName}}`,
  `{{meetingTitle}}`, `{{hostName}}`, `{{date}}`) + bounded length → else **422
  BRANDING_PATTERN_INVALID** (prior pattern retained).
- `starterTheme` ∈ `NONE|CLINIC|FIRM|SCHOOL|STUDIO`. Adopting a starter seeds the
  palette to that theme's AA-by-default defaults (the org may then override).
- `logoAssetId`: must reference a `BrandAsset` owned by **this** org → else 404.
- `whiteLabel: true` accepted **only** when entitled (015) → else **403
  BRANDING_NOT_ENTITLED**; the rest of the body still saves (base branding works,
  US5-AS2). `whiteLabel: false` always accepted.

**200** the saved branding (same shape as GET, `source: "ORG"`, with the derived
`appliedTheme` + `effectiveWhiteLabel`).

**Audit** (FR-018), emitted **in the same transaction** as the upsert:
- `branding.settings.updated` — `oldValue`/`newValue` (changed fields only),
  `targetType: "BrandingSettings"`, `targetId: <orgId>`, actor, correlation id.
- `branding.starter_theme.adopted` — when `starterTheme` changed.
- `branding.white_label.toggled` — when `whiteLabel` changed (records intent +
  effective).
- `branding.palette.clamped` — informational, when the engine adjusted a color.

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED` (non-Owner/Admin incl.
**Auditor**, recorded), `403 MFA_ENROLLMENT_REQUIRED` (Owner/Admin without MFA),
`403 BRANDING_NOT_ENTITLED` (white-label gate), `404 NOT_FOUND` (foreign org / foreign
logo asset), `422 BRANDING_PALETTE_UNSAFE`, `422 BRANDING_PATTERN_INVALID`.
