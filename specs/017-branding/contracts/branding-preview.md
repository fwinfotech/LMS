# Contract: Branding preview (US2/US3; FR-005/FR-006/FR-013)

Conventions: [README.md](./README.md). Computes the **applied theme** (the
accessibility-safe CSS-variable tokens) + any **contrast adjustments** for a
**candidate** palette / starter theme **without saving** — the server-authoritative
half of the editor's live preview (FR-013). The editor also runs the same
`@repo/shared` engine client-side for instant feedback; this route confirms the exact
applied result the server will store/serve (the two agree by construction — they call
the same pure function).

---

## POST /orgs/:orgId/admin/branding/preview

Permission `branding:read` (Owner, Admin, Auditor — a non-mutating computation; nothing
is written, no audit). Returns the derived theme for the candidate palette.

**Request body** (whitelist-validated)
```json
{
  "palette": { "primary": "#9fd0ff", "accent": "#0a7c5a", "surface": "#f5f7fa" },
  "starterTheme": "CLINIC"
}
```
- `palette.*`: valid sRGB hex. If `starterTheme` is given and `palette` omitted, the
  starter's default palette is previewed.

**200**
```json
{
  "appliedTheme": {
    "tokens": {
      "primary": "#1f6fd0", "onPrimary": "#ffffff",
      "surface": "#f5f7fa", "onSurface": "#1a1d21",
      "accent": "#0a7c5a", "onAccent": "#ffffff", "focus": "#1f6fd0"
    },
    "adjustments": [
      { "token": "primary", "from": "#9fd0ff", "to": "#1f6fd0", "reason": "AA_CONTRAST", "ratioBefore": 1.6, "ratioAfter": 4.7 }
    ]
  },
  "safe": true
}
```
- `adjustments` is the list the editor surfaces to the configurer ("we adjusted your
  *primary* to keep text legible"), FR-006/SC-003. Empty when the palette is AA as
  chosen (US2-AS1).
- `safe` = `true` when an AA-accessible applied theme exists (possibly via adjustment);
  `false` when a required pair has **no** AA derivation — in that case the response
  carries `safe: false` and the offending color so the editor can warn **before** the
  user attempts a save (the PUT would reject with `422 BRANDING_PALETTE_UNSAFE`).

**Errors**: `400 VALIDATION_FAILED` (bad hex / unknown starter), `403 PERMISSION_DENIED`,
`404 NOT_FOUND` (foreign org). This route never returns 422 (it *reports* unsafety via
`safe:false` rather than rejecting — it is a preview, not a write).
