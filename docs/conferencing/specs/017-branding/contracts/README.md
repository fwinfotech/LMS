# Contracts — Branding & White-Labeling (017)

**OpenAPI-first** (Article XI). Every endpoint below is implemented in NestJS with
`class-validator` DTOs + `@nestjs/swagger` decorators; the OpenAPI 3.1 document is
emitted to `apps/api/openapi.json` and the typed client regenerated into
`packages/api-client` (`pnpm --filter @repo/api-client generate`). `apps/admin`
(editor) and `apps/web` (branded join page) consume **`@repo/api-client` only**
(Article XIX) and mock HTTP from the contract via MSW (Article XX).

## Conventions

- **Two surface families:**
  - **Authenticated admin config** — org-scoped under `/orgs/:orgId/admin/branding...`,
    carrying `@OrgScoped()` + `@RequirePermission(...)`. The `PermissionsGuard` binds
    `:orgId` to the actor's ACTIVE membership; a foreign org id surfaces as **404
    NOT_FOUND** (tenant isolation, Article VII). Reads/writes go through
    `TenantPrismaService`.
  - **Public participant surfaces** — `@Public()` routes under `/branding/...` that
    resolve the org **from an opaque asset id or a join token, never from a
    client-supplied org id** (the 008/013 public-path pattern). No org enumeration is
    possible; cross-tenant access is unrepresentable (research R7/R8).
- **Auth**: Bearer access token (feature 001) on admin routes; none on public routes.
  Missing/invalid on an admin route → **401**.
- **Validation**: global `ValidationPipe` (whitelist + forbidNonWhitelisted). A bad
  body/param → **400 VALIDATION_FAILED** (or a specific code below).
- **Server-authoritative theming** (FR-022): the **applied theme** (CSS-variable
  tokens after WCAG 2.2 AA validation/clamping) and the **effective white-label** flag
  are always computed server-side from the saved settings + the 015 entitlement
  answer, via the shared `deriveAppliedTheme` engine in `@repo/shared`. The client
  never decides the theme.
- **Audit**: every config **write** emits through the 009 `AuditRecorder` **in the
  same transaction** (no unaudited path, FR-018); a write whose audit fails rolls back.
- **Entitlement gating** (FR-014/FR-015): `whiteLabel` is gated by 015's
  `EntitlementService.isEntitled(org, 'branding.whiteLabel')` (default-deny). Base
  branding (logo/colors/pattern/configs/starter) is always available.

## Permissions used / added

| Permission | Holders | Kind | Used by |
|---|---|---|---|
| **`branding:read`** *(new, read)* | Owner, Admin, Auditor | read | branding GET, preview |
| **`branding:manage`** *(new, mutating + privileged + MFA-gated)* | Owner, Admin | write | branding PUT, logo upload |

`branding:manage` is added to `MUTATING_PERMISSIONS` **and** `PRIVILEGED_PERMISSIONS`
in `packages/shared/src/rbac.ts` and is **not** granted to AUDITOR, so the
Auditor-read-only matrix test automatically covers it (Article VI, FR-020).
`branding:read` is **never** in `MUTATING_PERMISSIONS`. The Auditor holds
`branding:read` only (can view, never edit — US1-AS5).

## Error codes (this feature)

See [errors.md](./errors.md). Summary:
- `400 VALIDATION_FAILED` — malformed body/param.
- `403 PERMISSION_DENIED` — non-holder (incl. Auditor on a write), recorded.
- `403 MFA_ENROLLMENT_REQUIRED` — Owner/Admin without MFA on a privileged write.
- `403 BRANDING_NOT_ENTITLED` — enabling `whiteLabel` without the 015 entitlement
  (base branding still saves).
- `404 NOT_FOUND` — foreign/unknown org, asset, or join token (indistinguishable —
  tenant isolation).
- `422 BRANDING_PALETTE_UNSAFE` — a palette with no AA-accessible derivation for a
  required pair; nothing saved (the brand intent is not silently shipped unsafe).
- `422 BRANDING_PATTERN_INVALID` — empty/malformed/unknown-token room-name pattern;
  prior pattern retained.
- `422 BRAND_ASSET_TYPE_NOT_ALLOWED` / `422 BRAND_ASSET_TOO_LARGE` — non-conforming
  upload; existing branding unchanged.

## Endpoint index

| Contract | Routes |
|---|---|
| [branding-settings.md](./branding-settings.md) | `GET`/`PUT /orgs/:orgId/admin/branding` |
| [branding-assets.md](./branding-assets.md) | `POST /orgs/:orgId/admin/branding/logo`, `GET /branding/assets/:assetId` *(public)* |
| [branding-preview.md](./branding-preview.md) | `POST /orgs/:orgId/admin/branding/preview` |
| [branding-public.md](./branding-public.md) | `POST /branding/join/resolve` *(public)* |

## Seam wiring (build-order obligations — not new public routes)

- **016 notification shell** — `NOTIFICATION_BRANDING_PORT` (016) is rebound by
  `BrandingModule` via `useExisting` to `OrgBrandingNotificationAdapter`; the
  `NotificationBranding` interface is **extended additively** with optional brand
  fields (`logoUrl?`, `primaryColor?`, `onPrimaryColor?`, `footerText?`, `whiteLabel?`).
  016 still owns delivery (NO-LIVE-SEND). (research R13)
- **013 certificate branding** — a new `CERTIFICATE_BRANDING_PORT` (added in the
  attendance module's seam set) is bound by `BrandingModule` via `useExisting`; the
  certificate presentation carries org name + logo. 013 still owns
  issuance/identity/verification. (research R12)

These are internal port rebinds, not HTTP routes; they are proven by integration tests
(branded vs. safe-default), not by the contract surface.

## Deliberately absent

- **No custom-domain provisioning routes** — V2 (FR-016/research R2). The `whiteLabel`
  flag exists and is gated; no CNAME/SSL endpoint is built.
- **No `GET /branding/public?org=<id>`** — accepting an org id from an unauthenticated
  client is a cross-tenant enumeration risk; the public surfaces resolve the org from
  an opaque asset id / join token only (research R7/R8).
- **No write route an Auditor could call** — the Auditor holds `branding:read` only.
- **No per-meeting / per-practitioner branding routes** — org-scoped only (research R5).
