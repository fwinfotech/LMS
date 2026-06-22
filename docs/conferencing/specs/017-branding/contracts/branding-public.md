# Contract: Public branded-join resolution (US1/US3; FR-009/FR-017/FR-019/FR-022)

Conventions: [README.md](./README.md). The single server-authoritative source the
**public branded join page** (`apps/web`) consumes to render an org's brand
*before/while joining*. It resolves the org **from the join token** (the same token
the page already resolves for meeting state) → meeting → owning org — **never** from a
client-supplied org id, so cross-tenant leakage is unrepresentable (research R8). It
returns the **effective** public branding (with white-label already entitlement-checked)
or the **safe default** when the org has no branding configured (FR-017).

---

## POST /branding/join/resolve  *(public)*

`@Public()`. No auth. Mirrors the existing `POST /join/resolve` token→org path.

**Request body**
```json
{ "token": "<the join token from the link>" }
```

**200** — effective public branding for the token's org
```json
{
  "organizationName": "Acme Clinic",
  "logoUrl": "/branding/assets/…",
  "appliedTheme": {
    "tokens": { "primary": "#1f5fbf", "onPrimary": "#ffffff", "surface": "#ffffff", "onSurface": "#1a1a1a", "accent": "#0a7c5a", "onAccent": "#ffffff", "focus": "#1f5fbf" }
  },
  "joinPageConfig": { "headline": "Welcome", "subtext": "…", "showLogo": true },
  "roomNameLabel": "Acme Clinic — Intake Session",
  "whiteLabel": false
}
```
- `appliedTheme.tokens` are the **AA-validated** tokens (computed server-side via
  `deriveAppliedTheme` — FR-022); the join page sets them as CSS variables. The page
  **never** receives raw brand colors to clamp itself.
- `logoUrl` points at the public asset-serve route ([branding-assets.md](./branding-assets.md));
  `null` when no logo (safe default).
- `roomNameLabel` is the org's room-name pattern resolved for this meeting (R11);
  falls back to the meeting title when no pattern is set.
- `whiteLabel` is the **effective** flag (`stored && isEntitled`): when `true`, the
  page removes VideoMeet's own marks where licensed; when the org is **not entitled**
  (or has it off), it is `false` and default marks remain (US5-AS2/AS3). Custom domain
  is **not** provisioned — the page is served on the default domain regardless
  (FR-016/US5-AS4).

**No branding configured** ⇒ the safe default body: `organizationName` = the org's
name, `logoUrl: null`, the default VideoMeet `appliedTheme.tokens`,
`joinPageConfig: {}`, `roomNameLabel` = the meeting title, `whiteLabel: false`
(FR-017 / US4-AS3).

**Data minimization** (Article IV/IX): the response carries only what the join page
renders — never the org id, never another org's data, never the branding `version` or
internal fields.

**Errors**: `403 JOIN_LINK_INVALID` / `403 JOIN_LINK_REVOKED` / `403 JOIN_LINK_EXPIRED`
(the token does not resolve — same semantics as `POST /join/resolve`). No 401 (public).
No org parameter accepted.
