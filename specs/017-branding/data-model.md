# Phase 1 Data Model — Feature 017: Branding & White-Labeling

**Branch**: `017-branding` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)
**Research**: [research.md](./research.md)

All additions are **additive** to `packages/database/prisma/schema.prisma` — no other
feature's model is rewritten. The migration is
`packages/database/prisma/migrations/20260612110000_branding/` (next in the strict
numeric/temporal sequence after `20260612100000_notifications`). Both new models are
added to `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (Article VII).

Conventions matched from the existing schema: `String @id @default(uuid())`,
`organizationId` FK with `@@index`, `createdAt @default(now())` / `updatedAt @updatedAt`,
`updatedByAccountId` provenance, Prisma `Json` for structured config, the 1:1 org-config
shape of `OrgMeetingDefaults` / `Subscription` (`@unique organizationId`).

---

## 1. `BrandingSettings` (NEW) — the per-org branding record (FR-001)

The single source of branding *intent* per organization. One row per org. The
**applied theme** and the **effective white-label** are **derived** (R3/R4), never
stored as truth.

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `organizationId` | `String @unique` | 1:1 with Organization (the `OrgMeetingDefaults`/`Subscription` shape). Tenant key. |
| `logoAssetId` | `String?` | FK → `BrandAsset.id` (the current logo). Null = no logo (safe default). |
| `palette` | `Json` | The chosen brand colors (intent), e.g. `{ primary, accent, surface, onPrimary?, onSurface? }` as sRGB hex strings. Validated on write (R4). |
| `roomNamePattern` | `String?` | Bounded `{{token}}` template (R11). Null = safe default (meeting title). |
| `emailBranding` | `Json` | Email-shell brand fields supplied to 016: `{ brandName?, footerText?, logoPlacement?, useThemeColors? }` (R13). |
| `joinPageConfig` | `Json` | Branded join-page elements: `{ headline?, subtext?, showLogo?, backgroundAssetId? }` (R8). Bounded/validated. `backgroundAssetId` is **reserved** (no V1 upload path populates it — background imagery is modeled-now/upload-deferred; see spec *Out of Scope*). |
| `starterTheme` | `BrandStarterTheme @default(NONE)` | The adopted per-vertical starter (R10). |
| `whiteLabel` | `Boolean @default(false)` | The **intent** flag (R3). Effective state = `whiteLabel && isEntitled(org,'branding.whiteLabel')`, recomputed on resolve. |
| `updatedByAccountId` | `String?` | Provenance (last configurer). |
| `version` | `Int @default(1)` | Optimistic/audit version; bumped on each save (last-validated-write-wins, per the spec edge case "concurrent branding edits"). |
| `createdAt` | `DateTime @default(now())` | |
| `updatedAt` | `DateTime @updatedAt` | |

**Relations**
- `organization Organization @relation(fields: [organizationId], references: [id])`
- `logo BrandAsset? @relation("BrandingLogo", fields: [logoAssetId], references: [id])`
- back-relation on `Organization`: `brandingSettings BrandingSettings?` (1:1)

**Indexes / constraints**
- `@@unique([organizationId])` — one record per org.
- (no extra index needed; the unique org key is the only access path.)

**Validation (boundary, Article XVII)**
- `palette`: each color a valid sRGB hex; the derived applied theme must reach AA or
  the save is rejected `BRANDING_PALETTE_UNSAFE` (422) (R4).
- `roomNamePattern`: non-empty when present; only known tokens; bounded length →
  else `BRANDING_PATTERN_INVALID` (422) (R11).
- `emailBranding` / `joinPageConfig`: shape + bounded string lengths; unknown keys
  rejected (whitelist).
- `whiteLabel=true` accepted only when entitled (R3) → else `BRANDING_NOT_ENTITLED`
  (403); base fields still save.

---

## 2. `BrandAsset` (NEW) — an uploaded brand asset (FR-003)

The logo (and any allowed imagery). **Bytes live in object storage** via
`BrandAssetStoragePort` (R6) — the row holds only the storage key + metadata. Never
committed; tenant-scoped on access.

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | Opaque; the public serve path resolves org from this id (R7). |
| `organizationId` | `String` | Tenant key. |
| `storageKey` | `String` | Org-namespaced: `org/<organizationId>/branding/<assetId>`. The bytes (AES-256-GCM at rest) live behind the port. |
| `contentType` | `String` | One of the allowed web-safe image types (R16). |
| `sizeBytes` | `Int` | Stored size; ≤ `BRAND_ASSET_MAX_SIZE_BYTES`. |
| `kind` | `BrandAssetKind @default(LOGO)` | LOGO \| BACKGROUND. **V1 builds the LOGO upload only**; `BACKGROUND` is reserved so background imagery attaches without reshape later (modeled-now/upload-deferred — see spec *Out of Scope* "Background-imagery upload (V1 = logo only)"). |
| `uploadedByAccountId` | `String?` | Provenance. |
| `createdAt` | `DateTime @default(now())` | |

**Relations**
- `organization Organization @relation(fields: [organizationId], references: [id])`
- `brandingLogos BrandingSettings[] @relation("BrandingLogo")` (a logo asset may be
  referenced by its org's settings)
- back-relation on `Organization`: `brandAssets BrandAsset[]`

**Indexes**
- `@@index([organizationId])` — list/cleanup per org.

---

## 3. Enums (NEW)

```prisma
/// Feature 017 — the adopted per-vertical starter theme (research R10). Reuses the
/// four product verticals (TemplateVertical) plus NONE (no starter / fully custom).
enum BrandStarterTheme {
  NONE      // no starter adopted (raw palette / VideoMeet default)
  CLINIC    // THERAPY vertical
  FIRM      // LEGAL vertical
  SCHOOL    // EDUCATION vertical
  STUDIO    // FITNESS vertical
}

/// Feature 017 — brand asset role.
enum BrandAssetKind {
  LOGO
  BACKGROUND
}
```

> The starter ↔ vertical mapping (CLINIC=THERAPY, FIRM=LEGAL, SCHOOL=EDUCATION,
> STUDIO=FITNESS) is encoded in the `STARTER_THEMES` constant in `@repo/shared`
> (R10); the enum keeps the product-facing label, the constant carries the palette.

---

## 4. `Organization` back-relations (additive)

Append under a `// Feature 017 back-relations (additive) — branding & white-labeling.`
comment:

```prisma
  brandingSettings  BrandingSettings?   // 1:1 org branding record
  brandAssets       BrandAsset[]        // uploaded brand assets
```

---

## 5. Derived (NOT persisted) — `AppliedTheme`

Per spec Key Entities, the accessibility-safe **applied theme** is computed by the
`@repo/shared` engine `deriveAppliedTheme(palette, starterTheme)` (R4) — it is the set
of CSS-variable color tokens actually applied after AA-contrast validation/clamping,
**plus** the list of adjustments made **plus** a `safe` flag. It is returned in API
responses (read, preview, public resolve) but is **never a stored source of truth**.
Re-derived on every resolve so it always reflects the current palette.

`AppliedTheme` shape (illustrative — what the **engine** (`@repo/shared`) returns):
```
{ tokens: { primary, onPrimary, surface, onSurface, accent, onAccent, focus },
  adjustments: [ { token: 'onPrimary', from: '#aaaaaa', to: '#3a3a3a', reason: 'AA_CONTRAST', ratioBefore, ratioAfter } ],
  safe: boolean,
  unsafeToken?: <token>  // present only when safe === false
}
```

> **Engine shape vs. API shape.** The engine returns `safe` (and `unsafeToken` when
> `safe === false`) *inside* the `AppliedTheme` object. The **API payloads do NOT nest
> these under `appliedTheme`**: the `appliedTheme` echoed in responses carries only
> `{ tokens, adjustments }`; `safe`/`unsafeToken` are lifted to **sibling** fields on the
> **preview** result (it reports rather than throws — see
> [contracts/branding-preview.md](./contracts/branding-preview.md)) and are **not** echoed
> on GET/PUT/public-resolve (those payloads only ever expose a saved/derivable — hence
> safe — theme; an unsafe save is rejected `BRANDING_PALETTE_UNSAFE` and never persisted).
> This split is the build-of-record (DTOs `AppliedThemeDto` + `BrandingPreviewResultDto`).
>
> The **effective white-label** flag (`effectiveWhiteLabel = whiteLabel &&
> isEntitled(org,'branding.whiteLabel')`) is likewise **NOT** part of the `AppliedTheme`
> object — it is a **sibling** field on the GET/PUT/public-resolve response payloads (see
> [contracts/branding-settings.md](./contracts/branding-settings.md)), recomputed on every
> resolve so a 015 entitlement downgrade takes effect immediately (US5-AS3).

---

## 6. Entitlement keys (consumed from feature 015, NOT owned here)

Read via `EntitlementService.isEntitled(orgId, featureKey)` (R3):

| Key | Meaning | Tier |
|---|---|---|
| `branding.whiteLabel` | May enable `whiteLabel` (remove default marks where licensed). | Higher-tier (premium/reseller). |
| `branding.customDomain` | Reserved for V2 custom-domain provisioning. | Higher-tier (V2). |

Base branding (logo, colors, room-name pattern, join-page config, email branding,
starter theme) has **no** entitlement key — it is always available per plan (R3).

These keys are added to the plan/add-on catalog `entitlements.features` arrays
**owned by 015** (the billing catalog seed); this feature only **reads** them. No
schema change in 015 is needed (features are free-form strings in the existing
`entitlements` JSON).

---

## 7. Migration plan

`20260612110000_branding/migration.sql` (generated by
`pnpm --filter @repo/database migrate:dev -- --name branding`):

- `CREATE TYPE "BrandStarterTheme"` / `CREATE TYPE "BrandAssetKind"`.
- `CREATE TABLE "BrandingSettings"` (+ `UNIQUE (organizationId)`, FK to Organization,
  FK to BrandAsset).
- `CREATE TABLE "BrandAsset"` (+ FK to Organization, `INDEX (organizationId)`).

No data backfill (both tables start empty; absence = safe default, FR-017). No
non-declarative constraint (no append-only/trigger needed — branding is mutable
config, audited via the 009 chain like `OrgMeetingDefaults`). No change to
`prisma/migrations-extra/append_only.sql`.

**Tenant registration** — add `'BrandingSettings'` and `'BrandAsset'` to
`TENANT_OWNED_MODELS` (`packages/database/src/tenant.ts`) so every authenticated
read/write auto-scopes to the org (Article VII). The **public** serve/resolve paths
use the raw global client and resolve the org from the opaque asset id / join token
(the 008/013 public-path split — R7/R8).

---

## 8. State & lifecycle

- **No branding row** ⇒ every surface renders the safe VideoMeet default (FR-017).
  First save creates the row (upsert-on-first-write, the `OrgMeetingDefaults` pattern).
- **Save** ⇒ validate (palette → AA-derivable or reject; pattern; configs;
  whiteLabel-entitlement) → upsert → bump `version` → in-tx audit (R15).
- **Logo upload** ⇒ validate type/size → sanitize SVG → store bytes via port →
  create `BrandAsset` row → set `BrandingSettings.logoAssetId` → in-tx audit.
- **Resolve (read / public)** ⇒ load row (or default) → `deriveAppliedTheme` →
  `effectiveWhiteLabel = whiteLabel && isEntitled(...)` → return tokens + adjustments
  + effective flags + logo URL. Pure/idempotent; no write.
- **Entitlement downgrade** ⇒ next resolve recomputes `effectiveWhiteLabel=false`;
  stored intent unchanged (no data loss); base branding retained (US5-AS3).
- **Concurrent edits** ⇒ last validated write wins; each is independently audited
  (edge case "concurrent branding edits"); `version` bumps make the history legible.
