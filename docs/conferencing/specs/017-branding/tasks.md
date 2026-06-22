# Tasks: Branding & White-Labeling

**Feature**: `017-branding` | **Branch**: `017-branding` | **Date**: 2026-06-13

**Input**: Design documents from `specs/017-branding/`
**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (user stories),
[research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/),
[quickstart.md](./quickstart.md)

**Tests**: INCLUDED. The spec mandates a test per acceptance criterion (constitution
Article XV/XX); plan §Constitution Check (XV/XX) requires API integration tests per
acceptance scenario incl. negatives, exhaustive engine unit tests, and admin/web
component tests over MSW. Every test task below traces to an acceptance scenario,
edge case, or success criterion.

**Organization**: Tasks are grouped by user story (priority order from spec.md) so each
story is an independently testable increment. `[P]` = parallelizable (different files,
no incomplete-task dependency).

## Format: `[ID] [P?] [Story?] Description with file path`

- **[P]**: different files, no dependency on an incomplete task → may run in parallel.
- **[Story]**: US1..US5 (user-story phases only; Setup/Foundational/Polish carry none).
- All paths are repo-root-relative (monorepo: `apps/api`, `apps/admin`, `apps/web`,
  `packages/*`).

## Build-order rule (this feature OWNS branding; it FILLS seams others stubbed)

- **Reads** feature 015 `EntitlementService` (`isEntitled(org,'branding.whiteLabel')`) —
  add the two branding feature keys to 015's billing catalog seed (free-form strings; no
  015 schema change). Read-only.
- **Fills** feature 014's admin branding seam-stub (`apps/admin/src/pages/branding/index.tsx`)
  — replace the placeholder body; the console shell/nav/route are unchanged.
- **Rebinds** feature 016's `NOTIFICATION_BRANDING_PORT` via `useExisting` (additive
  interface extension; 016 still owns delivery, NO-LIVE-SEND).
- **Adds + binds** a new `CERTIFICATE_BRANDING_PORT` in the attendance module's seam set
  (013 has no certificate-branding seam today) and binds the real adapter from
  `BrandingModule`; 013 still owns issuance/identity/verification.
- **Server-authoritative + no-drift**: the theme engine + starter themes live in
  `packages/shared` so the API resolver, admin live preview, and web join page compute an
  identical applied theme.
- **CRITICAL accessibility**: the engine enforces WCAG 2.2 AA contrast regardless of the
  chosen palette (clamp/derive, inform the configurer, reject only the unrecoverable
  palette). This is the headline correctness guarantee — proven in US2 with deliberately
  sub-AA palettes.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the cross-cutting boundary scaffolding every story builds on. **NOTE:
much of this is PRE-PRESENT** (the orchestrator pre-seeded the additive boundary artifacts —
see "Pre-scaffolded state" below); these tasks VERIFY-and-fix-on-mismatch rather than create
from scratch. Do NOT regenerate the migration (it already exists) or duplicate enum/permission/
error-code/env entries.

> **Pre-scaffolded state (verified present at task-authoring time)** — `schema.prisma`
> (`BrandStarterTheme`, `BrandAssetKind`, `BrandingSettings`, `BrandAsset`, `Organization`
> back-relations); the migration `packages/database/prisma/migrations/20260612110000_branding/
> migration.sql`; `TENANT_OWNED_MODELS` (both models); `rbac.ts` (`branding:read`/`branding:manage`
> in the matrix + `MUTATING_PERMISSIONS` + `PRIVILEGED_PERMISSIONS`); `audit.ts` `BRANDING_ACTIONS`
> + the recorder allow-list spread; `env.ts` (`BRAND_ASSET_*`); `error-codes.ts` (the five branding
> codes); the 015 `billing-catalog.seed.ts` entitlement keys (`branding.whiteLabel` on a premium
> plan + the `white_label` add-on; `branding.customDomain` V2-reservation comment); the admin
> `/branding` route + nav link + `branding.title`/`branding.placeholder` i18n stubs.

- [X] T001 [P] **Verify** (do NOT recreate) `packages/database/prisma/schema.prisma` defines
  `enum BrandStarterTheme` (NONE|CLINIC|FIRM|SCHOOL|STUDIO), `enum BrandAssetKind`
  (LOGO|BACKGROUND), `model BrandingSettings` (`@unique organizationId`, `logoAssetId?` FK,
  `palette Json`, `roomNamePattern?`, `emailBranding Json`, `joinPageConfig Json`,
  `starterTheme @default(NONE)`, `whiteLabel @default(false)`, `updatedByAccountId?`,
  `version @default(1)`, timestamps), `model BrandAsset` (`organizationId`, `storageKey`,
  `contentType`, `sizeBytes`, `kind @default(LOGO)`, `uploadedByAccountId?`, `createdAt`,
  `@@index([organizationId])`), and the `Organization` back-relations
  (`brandingSettings BrandingSettings?`, `brandAssets BrandAsset[]`) — all matching
  [data-model.md](./data-model.md) §1–4 exactly. Fix only on mismatch.
- [X] T002 **Verify** (do NOT regenerate) the additive migration
  `packages/database/prisma/migrations/20260612110000_branding/migration.sql` exists, is
  additive (two enums + two tables + unique/FK/index, no DROP/ALTER on existing models), and
  is applied: `pnpm --filter @repo/database exec prisma migrate status` (apply with
  `prisma migrate deploy`/`migrate:dev` if pending). Regenerate the Prisma client if needed.
  (depends on T001)
- [X] T003 [P] **Verify** `'BrandingSettings'` and `'BrandAsset'` are in `TENANT_OWNED_MODELS`
  in `packages/database/src/tenant.ts` (Article VII auto-scoping for authenticated paths).
  Add only if absent.
- [X] T004 [P] **Verify** `branding:read` (Owner/Admin/Auditor) and `branding:manage`
  (Owner/Admin only) are in `PERMISSIONS`, `ROLE_PERMISSIONS` (Owner+Admin both; Auditor
  `branding:read` only; Host/Assistant/Participant neither), `MUTATING_PERMISSIONS`
  (`branding:manage` only — NOT `branding:read`), and `PRIVILEGED_PERMISSIONS`
  (`branding:manage`, MFA-gated) in `packages/shared/src/rbac.ts`. Also confirm
  `packages/shared/src/audit.ts` `BRANDING_ACTIONS` + `BrandingAction` and the API recorder
  allow-list spread (`...BRANDING_ACTIONS`) in `apps/api/src/audit/audit-recorder.service.ts`.
  Fix only on mismatch.
- [X] T005 [P] **Verify** the five branding error codes are in the `ERROR_CODES` tuple in
  `apps/api/src/common/error-codes.ts`: `BRANDING_NOT_ENTITLED` (403),
  `BRANDING_PALETTE_UNSAFE` (422), `BRANDING_PATTERN_INVALID` (422),
  `BRAND_ASSET_TYPE_NOT_ALLOWED` (422), `BRAND_ASSET_TOO_LARGE` (422) per
  [contracts/errors.md](./contracts/errors.md). Add only if absent.
- [X] T006 [P] **Verify** `BRAND_ASSET_STORAGE_DIR` (default `.branding`),
  `BRAND_ASSET_ENC_KEY` (base64 32 bytes, dev default 32 zero bytes), and
  `BRAND_ASSET_MAX_SIZE_BYTES` (default 2 MiB = 2097152) are in the Zod schema, the `ApiEnv`
  interface, and the loader mapping in `apps/api/src/config/env.ts`, and documented in
  `apps/api/.env.example` (add the example entries if missing).
- [X] T007 [P] **Verify** (do NOT recreate) the two branding capability keys are seeded in
  015's billing catalog so an entitled plan/add-on can grant white-label: `'branding.whiteLabel'`
  in a premium plan's `entitlements.features` AND in a `white_label` add-on, plus the
  `'branding.customDomain'` V2-reservation comment, in `apps/api/src/billing/billing-catalog.seed.ts`
  (free-form strings; no 015 schema change — read-only consumption by this feature). Add only on
  mismatch. PRE-SCAFFOLDED (the orchestrator pre-seeded these keys).
- [X] T008 [P] Gitignore the brand-asset storage dir: confirm/add `.branding/` to the repo
  `.gitignore` (assets are never committed — FR-003).

**Checkpoint**: schema migrated + applied, tenant-scoped, RBAC + audit catalog + env + error
codes verified present, entitlement keys seeded. Foundational work can begin.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The pieces every user story depends on — the shared accessibility-safe theme
engine + starter themes (US1/US2/US3 all consume it), the asset storage port, the audit
event builder, the DTOs, and the empty `BrandingModule` wired into the app. **No user
story can start until this phase is complete.**

### Shared theme engine + starter themes (the no-drift core)

- [X] T009 [P] Implement the pure accessibility-safe theme engine
  `deriveAppliedTheme(palette, starterTheme?) → { tokens, adjustments[], safe }` in
  `packages/shared/src/theme-engine.ts`: sRGB-hex parse, WCAG 2.2 relative-contrast ratio,
  per-pair AA thresholds (4.5:1 normal text, 3:1 large text/essential UI/focus), OKLCH/HSL
  lightness-search clamp/derive (hold hue/chroma), produce the
  `{ primary, onPrimary, surface, onSurface, accent, onAccent, focus }` token set + the
  `adjustments[]` list (token, from, to, reason, ratioBefore, ratioAfter), and
  `safe:false` when a required pair has no AA derivation. Dependency-light pure TS, no
  `any` (research R4; data-model §5).
- [X] T010 [P] Define the four AA-by-default starter themes (`STARTER_THEMES`:
  CLINIC=THERAPY, FIRM=LEGAL, SCHOOL=EDUCATION, STUDIO=FITNESS — palette +
  layout/placement hints, reusing `TemplateVertical`) in
  `packages/shared/src/starter-themes.ts` (research R10).
- [X] T011 Re-export the engine, the starter themes, and their types (`AppliedTheme`,
  `ThemeTokens`, `ThemeAdjustment`, `BrandPalette`, `StarterThemeKey`) from
  `packages/shared/src/index.ts`. (depends on T009, T010)

### API foundational scaffolding

- [X] T012 [P] Implement `BrandAssetStoragePort` (`put/get/delete`, org-namespaced key
  `org/<organizationId>/branding/<assetId>`) + the `FilesystemBrandAssetStorageAdapter`
  (AES-256-GCM at rest using `BRAND_ASSET_ENC_KEY`, traversal-safe key path, idempotent
  delete, filesystem fallback under `BRAND_ASSET_STORAGE_DIR`) in
  `apps/api/src/branding/brand-asset-storage.port.ts` (research R6, mirrors the
  recording/file object-storage ports).
- [X] T013 [P] Implement the `BrandingEvents` audit-event builder (`branding.settings.updated`,
  `branding.logo.uploaded`, `branding.starter_theme.adopted`, `branding.white_label.toggled`,
  `branding.palette.clamped`) — actor, action, target (orgId/assetId), old/new, correlation
  id — in `apps/api/src/branding/branding-events.ts` (research R15, mirrors `AdminEvents`).
- [X] T014 [P] Implement the class-validator + `@nestjs/swagger` DTOs in
  `apps/api/src/branding/dto/branding.dto.ts`: `UpdateBrandingDto` (partial upsert body),
  `BrandingSettingsDto` (GET/PUT 200 shape incl. `appliedTheme`, `effectiveWhiteLabel`,
  `source`), `BrandingPreviewDto` (preview body), `BrandingPreviewResultDto`
  (`appliedTheme` + `safe`), `LogoUploadResultDto`, `PublicBrandingResolveDto`
  (request body) and `PublicBrandingDto` (data-minimized public 200 shape). Validate sRGB
  hex, the bounded room-name token set (`{{orgName}}`,`{{meetingTitle}}`,`{{hostName}}`,
  `{{date}}`), and whitelist `emailBranding`/`joinPageConfig` keys (Article XVII).
- [X] T015 Extend the 016 `NotificationBranding` interface **additively** with optional
  brand fields (`logoUrl?`, `primaryColor?`, `onPrimaryColor?`, `footerText?`,
  `whiteLabel?`) in `apps/api/src/notifications/ports/notification-branding.port.ts` — the
  default adapter and 016's existing render path stay valid (additive only). **Also ensure
  the binding is overridable** (verify-and-fix-on-mismatch): `NotificationsModule` must (a)
  `export NOTIFICATION_BRANDING_PORT` (it must be in the module `exports`, not only the
  adapter classes) so a downstream importer can rebind it, and (b) the notification
  render/delivery service must INJECT `NOTIFICATION_BRANDING_PORT` (the port is consumed by
  the render path, not merely declared). The brand fields are wired into the email-shell
  content in US4 (T046). (research R13)
- [X] T016 [P] Add the new `CERTIFICATE_BRANDING_PORT` symbol + interface
  (`resolve(query) → { organizationName, logoUrl? }`) + a `DefaultCertificateBrandingAdapter`
  (org name only, no logo — the safe default) in
  `apps/api/src/attendance/certificate-branding.port.ts`, then in
  `apps/api/src/attendance/attendance.module.ts` (a) provide `DefaultCertificateBrandingAdapter`,
  (b) bind `{ provide: CERTIFICATE_BRANDING_PORT, useExisting: DefaultCertificateBrandingAdapter }`,
  and (c) **add `CERTIFICATE_BRANDING_PORT` (and the default adapter) to the module `exports`** so
  `BrandingModule` can rebind it via `useExisting` (the `PRESENCE_SEGMENT_PORT`/`ATTENDANCE_VERDICT_PORT`
  export precedent in the same file). 013 thus has the seam before 017 fills it (research R12,
  mirrors `CERTIFICATE_NOTIFICATION_PORT`).
- [X] T017a [P] Create the dependency-light `BrandingSeamModule` in
  `apps/api/src/branding/branding-seam.module.ts` — it holds `BrandingResolverService` +
  the two org-backed seam adapters (`OrgBrandingNotificationAdapter`,
  `OrgCertificateBrandingAdapter`) and depends ONLY on the global `PRISMA` + `API_ENV` (no
  `BillingModule`/`NotificationsModule`/`AttendanceModule`), so the SEAM-OWNING modules can
  import it and rebind their own port WITHOUT a cycle (the "seam-owner-rebinds" pattern). It
  exports all three providers. (depends on T026, T046, T047 — declares the providers the
  resolver/adapters implement; the leaf module itself is created here and its providers are
  filled in US1/US4.)
- [X] T017 Create the (initially provider-only) `BrandingModule` in
  `apps/api/src/branding/branding.module.ts` importing `RbacModule` (TenantPrismaService),
  `AuthModule`, `AuditModule`, `BillingModule` (EntitlementService — the authoritative
  white-label gate on the WRITE path), and `BrandingSeamModule` (the dependency-light
  resolver used by the GET/public controllers) — acyclic (consumer → owner) — and register
  it in `apps/api/src/app.module.ts`. **The two cross-feature SEAM rebinds (016/013) are NOT
  done here** — they live at the OWNING modules' declaration sites (T048), so BrandingModule
  does NOT import NotificationsModule/AttendanceModule (that would invert the acyclic graph).
  Controllers/services are added in the story phases. (depends on T012, T013, T014, T015,
  T016, T017a)

**Checkpoint**: shared engine + starter themes exported, storage port + audit builder +
DTOs + both seam ports exist, BrandingModule mounts. User stories can now proceed.

---

## Phase 3: User Story 1 — Owner applies logo + brand colors (Priority: P1) 🎯 MVP

**Goal**: An Admin/Owner uploads a logo and sets theme colors; the org's join page, themed
in-call chrome, and branded emails reflect them consistently; the change is audited; a
second org is unaffected; an Auditor can view but not edit.

**Independent Test**: Configure logo + colors as Admin for org A, load A's join page and
render one of A's emails — both show A's logo/colors; the write is audited; org B's
surfaces are untouched; an Auditor's save is denied.

### Tests for User Story 1 (write FIRST; must FAIL before implementation) ⚠️

- [ ] T018 [P] [US1] API integration test: Admin uploads a logo + sets palette via
  `PUT/POST /orgs/:orgId/admin/branding[/logo]`, then `GET` returns the saved logo + palette
  + the derived `appliedTheme`; assert `branding.settings.updated` + `branding.logo.uploaded`
  audit rows (actor/what/time) — US1-AS1/SC-006 — in
  `apps/api/test/us1-branding-logo-colors.spec.ts`.
- [ ] T019 [P] [US1] API integration test: public `POST /branding/join/resolve` for a
  configured org returns its logo URL + applied tokens (US1-AS2/FR-009); the rebound
  `NOTIFICATION_BRANDING_PORT` returns the org's brand fields for an email render
  (US1-AS3/FR-010) — in `apps/api/test/us1-branding-surfaces.spec.ts`.
- [ ] T020 [P] [US1] API integration test (tenant isolation): org A's asset id / join token
  never returns org B's branding; a foreign org id on the admin route is 404; org B's
  surfaces show only B's branding — US1-AS4/FR-019/SC-004 — in
  `apps/api/test/us1-branding-tenant-isolation.spec.ts`.
- [ ] T021 [P] [US1] API integration test (authorization): Auditor `GET` succeeds but
  Auditor `PUT`/logo upload is 403 PERMISSION_DENIED (recorded); a non-holder is denied —
  US1-AS5/FR-020 — in `apps/api/test/us1-branding-authz.spec.ts`.
- [ ] T022 [P] [US1] API integration test (asset upload limits + public serve): a wrong
  type → 422 BRAND_ASSET_TYPE_NOT_ALLOWED and an oversize → 422 BRAND_ASSET_TOO_LARGE, both
  leaving existing branding unchanged (FR-004); `GET /branding/assets/:assetId` streams the
  stored bytes with the stored content-type; a missing/unreadable object → 404 and the
  surface falls back to no-logo (edge cases) — in `apps/api/test/us1-branding-assets.spec.ts`.
- [ ] T023 [P] [US1] Engine guard test: the shared `deriveAppliedTheme` re-export is
  importable and a normal AA palette yields zero adjustments (sanity, complements US2's
  exhaustive suite) — in `packages/shared/src/theme-engine.test.ts` (extends T037's file if
  already created; otherwise creates it).

### Implementation for User Story 1

- [X] T024 [US1] Implement `BrandingService` (read/upsert) in
  `apps/api/src/branding/branding.service.ts`: `get(orgId)` returns the saved row or the
  safe DEFAULT (FR-017); `upsert(orgId, dto, actor)` validates palette via the engine
  (reject `BRANDING_PALETTE_UNSAFE` when not AA-derivable), validates the room-name pattern
  (`BRANDING_PATTERN_INVALID`), whitelists the configs, bumps `version`, and emits the
  audit event **in the same transaction** through `AuditRecorder`. White-label gating is
  layered in US5 (T046). (depends on T011, T013, T017)
- [X] T025 [US1] Implement the logo-upload path in `BrandingService` (and/or a helper):
  validate type/size (`BRAND_ASSET_TYPE_NOT_ALLOWED`/`BRAND_ASSET_TOO_LARGE`), **sanitize
  SVG** (strip script/handlers/external entities — XSS guard for public serve, research
  R16), store bytes via `BrandAssetStoragePort`, create the `BrandAsset` row, set
  `logoAssetId`, audit `branding.logo.uploaded` in-tx — in
  `apps/api/src/branding/branding.service.ts`. (depends on T012, T024)
- [X] T026 [US1] Implement `BrandingResolverService` in
  `apps/api/src/branding/branding-resolver.service.ts`: compute the effective public
  branding (org display name, logo URL, applied tokens via `deriveAppliedTheme`, resolved
  room-name label, join-page config, effective whiteLabel) from a row-or-default; used by
  the public resolve and the seam adapters. (depends on T011, T024)
- [X] T027 [US1] Implement `BrandingController` `GET`/`PUT /orgs/:orgId/admin/branding`
  (`@OrgScoped`, `@RequirePermission('branding:read'|'branding:manage')`, MFA-gated PUT) in
  `apps/api/src/branding/branding.controller.ts` per
  [contracts/branding-settings.md](./contracts/branding-settings.md). (depends on T024)
- [X] T028 [US1] Implement `BrandingAssetController` `POST /orgs/:orgId/admin/branding/logo`
  (`branding:manage`) and the **public** `GET /branding/assets/:assetId` (`@Public()`,
  resolves org from the opaque asset id only, streams decrypted bytes with content-type +
  cache header, 404 on missing) in `apps/api/src/branding/branding-asset.controller.ts` per
  [contracts/branding-assets.md](./contracts/branding-assets.md). (depends on T025)
- [X] T029 [US1] Implement the **public** `BrandingPublicController`
  `POST /branding/join/resolve` (`@Public()`, resolves org from the join token only,
  returns data-minimized effective branding, safe default when none) in
  `apps/api/src/branding/branding-public.controller.ts` per
  [contracts/branding-public.md](./contracts/branding-public.md). (depends on T026)
- [X] T030 [US1] Register `BrandingService`, `BrandingResolverService`, the three
  controllers, and the `BrandAssetStoragePort` binding in
  `apps/api/src/branding/branding.module.ts`. (depends on T027, T028, T029)

**Checkpoint**: US1 fully functional — branding is authored, audited, served to public
surfaces, tenant-isolated, and Auditor-read-only. This is the deployable MVP.

---

## Phase 4: User Story 2 — Theme engine guarantees AA contrast regardless of palette (Priority: P1)

**Goal**: A deliberately sub-AA palette is clamped/derived so the rendered surface meets
WCAG 2.2 AA and the configurer is informed; an unrecoverable palette is rejected; every
saved palette (passing or adjusted) renders AA; starter themes are AA out of the box.

**Independent Test**: Submit a failing palette → preview/PUT return adjustments + AA tokens
and inform the configurer; submit a pathological palette → preview `safe:false`, PUT 422
BRANDING_PALETTE_UNSAFE (nothing saved); adopt each starter → zero adjustments.

### Tests for User Story 2 (write FIRST; must FAIL before implementation) ⚠️

- [ ] T031 [P] [US2] Engine unit suite (exhaustive): an already-AA palette → applied
  as-chosen, zero adjustments (US2-AS1); a sub-AA pair → clamped/derived to AA with an
  `adjustments[]` entry naming the color (US2-AS2/FR-006/SC-003); every saved/derived token
  pair meets AA for normal text (4.5:1) and essential UI/focus (3:1) (US2-AS3/SC-002); a
  pathological palette (no AA derivation) → `safe:false` with the offending color; each
  starter theme → AA with zero adjustments (US2-AS4) — in
  `packages/shared/src/theme-engine.test.ts`.
- [ ] T032 [P] [US2] API integration test: `POST /orgs/:orgId/admin/branding/preview`
  returns `appliedTheme.adjustments` + `safe:true` for a clampable palette and `safe:false`
  for an unrecoverable one (never throws — it reports); `PUT` with the unrecoverable palette
  → 422 BRANDING_PALETTE_UNSAFE and nothing persisted; `PUT` with a clampable palette stores
  the brand intent and returns the AA `appliedTheme` + a `branding.palette.clamped` audit
  row — US2-AS2/AS3, FR-005/FR-006 — in `apps/api/test/us2-theme-engine-aa.spec.ts`.

### Implementation for User Story 2

- [X] T033 [US2] Implement `BrandingPreviewController`
  `POST /orgs/:orgId/admin/branding/preview` (`branding:read`, non-mutating, no audit;
  reports `safe:false` instead of throwing) in
  `apps/api/src/branding/branding.controller.ts` (or a sibling) per
  [contracts/branding-preview.md](./contracts/branding-preview.md). (depends on T011, T024)
- [X] T034 [US2] Wire the engine's reject path + the `branding.palette.clamped` audit event
  into `BrandingService.upsert` (the unsafe-palette rejection and the clamp notice) in
  `apps/api/src/branding/branding.service.ts`. (depends on T024, T031)
- [X] T035 [US2] Implement starter-theme adoption in `BrandingService.upsert` — adopting a
  `starterTheme` seeds the palette to that theme's AA defaults (then customizable) and
  audits `branding.starter_theme.adopted` — in
  `apps/api/src/branding/branding.service.ts`. (depends on T010, T024)

**Checkpoint**: US1 + US2 work — no saved palette can ship an inaccessible surface; the
configurer is always informed of any clamp; starter themes are AA by default.

---

## Phase 5: User Story 3 — Admin configures branding from the console with live preview (Priority: P1)

**Goal**: Fill 014's branding seam-stub with the real editor (logo, palette with
accessibility feedback, starter theme, room-name pattern, email branding, join-page config)
+ a live preview reflecting edits (incl. contrast clamp) before save — within the unchanged
console shell; non-admins are denied.

**Independent Test**: Open the admin Branding section (populated, not a placeholder); change
fields with live preview reflecting each change incl. a clamp; save → settings persist +
audited + surfaces adopt them; a non-admin is denied.

### Tests for User Story 3 (write FIRST; must FAIL before implementation) ⚠️

- [X] T036 [P] [US3] Admin component test (MSW from the OpenAPI contract): the Branding
  page renders the real editor (no `branding-placeholder`), within the console shell;
  changing palette shows a live preview incl. an adjustment notice when clamped
  (US3-AS1/AS2); Save calls `PUT` and reflects success; a non-admin role sees the editor
  disabled/denied (US3-AS4) — in `apps/admin/src/pages/branding/branding.test.tsx`.
- [X] T037 [P] [US3] Web component test (MSW): the branded join page applies the resolved
  applied-theme tokens (CSS variables) + the org logo for a configured org, and falls back
  to the safe default (no logo, default tokens) when branding is absent — US1-AS2/FR-009/
  FR-017 — in `apps/web/src/pages/join/join.test.tsx`. Also assert (here or in a sibling
  `session` test) that the **themed in-call chrome** wrapped in `BrandThemeProvider` carries
  the same `--brand-*` tokens for a configured org and the safe-default tokens when absent
  (FR-002/SC-001).

### Implementation for User Story 3 — contract regen FIRST (Article XI/XIX)

- [X] T038 [US3] Regenerate the OpenAPI contract + typed client after the API surface lands:
  `pnpm --filter @repo/api-client generate` (emits `apps/api/openapi.json`, updates the
  committed `packages/api-client/src/schema.ts`). (depends on T027, T028, T029, T033)
- [X] T039 [P] [US3] Add the admin branding hook `use-branding.ts` (TanStack Query over
  `@repo/api-client` — GET, PUT, preview, logo upload) in
  `apps/admin/src/hooks/use-branding.ts`. (depends on T038)
- [X] T040 [P] [US3] Add the web public-branding hook `use-branding.ts` (calls
  `POST /branding/join/resolve` via `@repo/api-client`) in
  `apps/web/src/hooks/use-branding.ts`. (depends on T038)
- [X] T041 [US3] Replace the stub body in `apps/admin/src/pages/branding/index.tsx` with the
  real editor (RHF + Zod, react-i18next): logo upload, palette picker, starter-theme
  selector, room-name pattern input, email-branding fields, join-page config, and a **live
  preview** that runs the shared `deriveAppliedTheme` client-side and confirms via the
  preview endpoint — surfacing any contrast adjustment (FR-013/FR-006). Console shell/nav/
  route unchanged (FR-012/SC-009). (depends on T039, T011)
- [X] T042 [P] [US3] Add the `brand-theme-provider.tsx` component (sets the
  `--brand-*` CSS variables from the resolved `appliedTheme.tokens`) in
  `apps/web/src/components/brand-theme-provider.tsx`. (depends on T040)
- [X] T043 [US3] Apply the brand theme + logo on the branded join page (consume the resolve
  payload via `use-branding.ts` + `BrandThemeProvider`) in
  `apps/web/src/pages/join/index.tsx`. (depends on T040, T042)
- [X] T043b [US3] Apply the same `BrandThemeProvider` to the **themed in-call chrome** so the
  session surface consumes the resolved `appliedTheme.tokens` (FR-002/FR-009/SC-001 name the
  themed in-call chrome as a V1 brandable surface — research R1). Wrap the in-call chrome entry
  `apps/web/src/pages/session/room.tsx` (the session shell; there is NO `session/index.tsx` —
  `room.tsx` is the entry) in `BrandThemeProvider` driven by the resolved branding; the in-call
  chrome reuses the join page's `use-branding.ts` resolve (same token set, no drift). No change
  to the 004 media flow — branding only restyles the chrome. (depends on T040, T042)
- [X] T044 [P] [US3] Add the branding editor + surface i18n keys (en + hi) — labels,
  preview, contrast-adjustment notice, errors — extending the existing `branding.*` stub
  keys in `apps/admin/src/locales/en.ts` + `apps/admin/src/locales/hi.ts` and the join-page
  branding strings in `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts`.

**Checkpoint**: US1 + US2 + US3 work — branding is authored end-to-end from the console with
live, accessibility-aware preview; the public surfaces (branded join page **and** themed
in-call chrome) render the saved branding.

---

## Phase 6: User Story 4 — Branding flows to certificates + notifications via their seams (Priority: P2)

**Goal**: With branding configured, certificates (013) carry the org name + logo and emails
(016) render in the branded shell; with branding absent, both fall back to the safe default;
013 issuance/verification and 016 delivery are unchanged (this feature supplies values only).

**Independent Test**: With branding set, issue a certificate (013) → org name + logo present;
render a notification (016) → branded shell; with branding absent → safe default for both;
013/016 core flows unchanged.

### Tests for User Story 4 (write FIRST; must FAIL before implementation) ⚠️

- [ ] T045 [P] [US4] API integration test: with branding configured, the certificate
  presentation carries org name + logo via the bound `CERTIFICATE_BRANDING_PORT` (US4-AS1)
  and a notification render carries org logo/colors via the rebound
  `NOTIFICATION_BRANDING_PORT` (US4-AS2); with branding **absent**, both fall back to the
  safe default — org name only, no logo (US4-AS3); 013 issuance/verify + 016 delivery are
  unchanged (US4-AS4) — in `apps/api/test/us4-branding-seams.spec.ts`.

### Implementation for User Story 4

- [X] T046 [P] [US4] Implement `OrgBrandingNotificationAdapter` (resolves
  `BrandingSettings` + applied theme + effective white-label → the 016 brand fields; safe
  default when none) in
  `apps/api/src/branding/adapters/org-branding-notification.adapter.ts`. Also wire the
  notification render/delivery path (the service that injects `NOTIFICATION_BRANDING_PORT` per
  T015) to render the resolved brand fields into the email-shell content (logo/colors/footer),
  replacing 016's plain-shell default while 016 still owns delivery (NO-LIVE-SEND). (depends on
  T026, T015)
- [X] T047 [P] [US4] Implement `OrgCertificateBrandingAdapter` (resolves org name + logo
  URL for the certificate layout; safe default when none) in
  `apps/api/src/branding/adapters/org-certificate-branding.adapter.ts`. (depends on T026)
- [X] T048 [US4] Rebind both ports at the SEAM-OWNING modules' declaration sites via
  `useExisting` (the seam-owner-rebinds pattern — the rebind lives where the port is
  CONSUMED so that module's own injector resolves the org adapter, keeping the graph
  acyclic): in `apps/api/src/notifications/notifications.module.ts` import `BrandingSeamModule`,
  add `OrgBrandingNotificationAdapter` to providers, and bind
  `{ provide: NOTIFICATION_BRANDING_PORT, useExisting: OrgBrandingNotificationAdapter }`
  (replacing the `DefaultNotificationBrandingAdapter` binding); in
  `apps/api/src/attendance/attendance.module.ts` import `BrandingSeamModule`, add
  `OrgCertificateBrandingAdapter` to providers, and bind
  `{ provide: CERTIFICATE_BRANDING_PORT, useExisting: OrgCertificateBrandingAdapter }`
  (replacing the `DefaultCertificateBrandingAdapter` binding). `BrandingSeamModule`
  (T017a) is the leaf both import — no cycle (NotificationsModule is itself imported by
  BillingModule, so it CANNOT import BillingModule back; this is why
  `BrandingResolverService` re-derives the white-label entitlement inline, proven equal by
  the parity test T053). (depends on T046, T047, T017a)
- [X] T049 [US4] Wire the certificate presentation to read `CERTIFICATE_BRANDING_PORT`
  (expose the resolved `organizationName` + `logoUrl` on the certificate DTO /
  verification presentation, without touching issuance/identity/verification) in
  `apps/api/src/attendance/certificate.service.ts` /
  `apps/api/src/attendance/dto/certificate.dto.ts`. (depends on T016)

**Checkpoint**: US1–US4 work — branding configured once propagates to certificates and
emails through the filled seams; absent branding is the safe default everywhere.

---

## Phase 7: User Story 5 — White-label is entitlement-gated; base branding is not (Priority: P2)

**Goal**: An entitled org enables `whiteLabel` (persisted, audited, honored where licensed);
a non-entitled org is gated (cannot enable) while base logo/colors still work; an
entitlement downgrade stops white-label being honored on next resolve (base retained); the
org is served on the default domain (custom domain is V2).

**Independent Test**: Entitled org → enable `whiteLabel`, persists + audited + public resolve
`whiteLabel:true`; non-entitled org → enabling → 403 BRANDING_NOT_ENTITLED while base saves;
downgrade → next resolve `effectiveWhiteLabel:false`, base retained; default domain regardless.

### Tests for User Story 5 (write FIRST; must FAIL before implementation) ⚠️

- [ ] T050 [P] [US5] API integration test: an entitled org enables `whiteLabel` →
  persisted + `branding.white_label.toggled` audit + public resolve `whiteLabel:true`
  (US5-AS1); a non-entitled org → 403 BRANDING_NOT_ENTITLED with the rest of the body still
  saved (US5-AS2); removing the entitlement → next `GET`/resolve `effectiveWhiteLabel:false`
  with base branding retained, no data loss (US5-AS3); served on the default domain
  regardless (US5-AS4/FR-016) — in `apps/api/test/us5-white-label-entitlement.spec.ts`.

### Implementation for User Story 5

- [X] T051 [US5] Add the `whiteLabel` entitlement gate to `BrandingService.upsert`: accept
  `whiteLabel:true` only when `EntitlementService.isEntitled(org,'branding.whiteLabel')` —
  else 403 BRANDING_NOT_ENTITLED while base fields still save; `whiteLabel:false` always
  accepted; audit `branding.white_label.toggled` (intent + effective) in
  `apps/api/src/branding/branding.service.ts` (research R3). (depends on T024)
- [X] T052 [US5] Compute `effectiveWhiteLabel = stored.whiteLabel && isEntitled(...)` on
  every resolve (read, public resolve, both seam adapters) in
  `apps/api/src/branding/branding-resolver.service.ts` so a downgrade takes effect on next
  resolve with no data loss (US5-AS3). (depends on T026, T051)

**Checkpoint**: All five user stories work independently. White-label is gated; base
branding is universal; downgrades are honored server-authoritatively.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Final validation, contract consistency, and the full quality gate.

- [ ] T053 [P] Add a composition/seam + parity test in
  `apps/api/test/branding-composition.spec.ts` proving (a) the import graph is acyclic and both
  ports resolve to the org-backed adapters (not the safe defaults) under DI via the
  seam-owner-rebinds wiring, and (b) the inline white-label entitlement re-derivation in
  `BrandingResolverService` (used on the notification seam path, which cannot import
  `BillingModule`) equals `EntitlementService.isEntitled(org,'branding.whiteLabel')` for the
  same org/plan states (so the notification-path effective white-label is faithful to 015).
- [ ] T054 [P] Confirm `apps/api/.env.example` documents `BRAND_ASSET_STORAGE_DIR`,
  `BRAND_ASSET_ENC_KEY`, `BRAND_ASSET_MAX_SIZE_BYTES`, and update `CLAUDE.md`'s standing
  decisions only if a new gotcha emerged (no speculative edits).
- [ ] T055 Re-run `pnpm --filter @repo/api-client generate` if any DTO changed in US4/US5
  (certificate DTO branding fields, white-label response) so the committed
  `packages/api-client/src/schema.ts` matches the final API. (depends on T049, T051)
- [ ] T056 Run the quickstart validation ([quickstart.md](./quickstart.md) Scenarios A–E)
  against the dev DB.
- [ ] T057 Run the full quality gate from repo root with `$env:DATABASE_URL` set to the dev
  DB: `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build`, and
  `pnpm -r --workspace-concurrency=1 test` (sequential package suites). On an apps/api
  "Worker exited unexpectedly" with no real assertion failure, re-run
  `pnpm --filter @repo/api test` (up to 3 attempts — Windows tinypool infra crash, not a
  code failure).

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — start immediately. T002 depends on T001.
- **Foundational (Phase 2)**: depends on Setup. Blocks all user stories. T011 depends on
  T009+T010; T017 depends on T012–T016.
- **User Stories (Phases 3–7)**: each depends on Foundational. US1 (P1) is the MVP and
  comes first. US2/US3 (P1) build on US1's service/controllers. US4/US5 (P2) depend on
  US1's resolver. Contract regen (T038) gates all frontend tasks (T039–T044).
- **Polish (Phase 8)**: depends on all desired stories complete.

### User-story dependencies

- **US1 (P1)**: after Foundational. Foundation of every other story (service + resolver +
  models).
- **US2 (P1)**: after US1's `BrandingService` exists (extends `upsert` + adds the preview
  route).
- **US3 (P1)**: after the API surface (US1+US2 routes) lands → contract regen → frontend.
- **US4 (P2)**: after US1's `BrandingResolverService` (the adapters reuse it).
- **US5 (P2)**: after US1's `upsert`/resolver (adds the entitlement gate + effective flag).

### Within each story

- Tests first (and must fail) → models/ports → services → controllers → integration.
- Backend before api-client regen (T038) before any frontend task.

---

## Parallel Opportunities

- **Setup**: T001 then {T003, T004, T005, T006, T007, T008} are all `[P]` (different files).
- **Foundational**: {T009, T010} `[P]`; {T012, T013, T014, T016} `[P]` (T015 edits the 016
  port file; T017a creates the seam leaf, then T017 joins them into BrandingModule).
- **US1 tests**: {T018, T019, T020, T021, T022, T023} all `[P]` (separate spec files).
- **US3 frontend** after T038: {T039, T040} `[P]`, {T042, T044} `[P]`.
- **US4 adapters**: {T046, T047} `[P]`.
- **Cross-story**: once Foundational completes, US4 and US5 backend work can proceed in
  parallel with US3 frontend work (different files), since all depend only on US1's service/
  resolver.

### Parallel example — User Story 1 tests

```text
# Launch all US1 integration tests together (separate files, all must fail first):
Task: T018 apps/api/test/us1-branding-logo-colors.spec.ts
Task: T019 apps/api/test/us1-branding-surfaces.spec.ts
Task: T020 apps/api/test/us1-branding-tenant-isolation.spec.ts
Task: T021 apps/api/test/us1-branding-authz.spec.ts
Task: T022 apps/api/test/us1-branding-assets.spec.ts
```

---

## Implementation Strategy

### MVP first (User Story 1 only)

1. Phase 1 Setup → Phase 2 Foundational (CRITICAL — blocks all stories).
2. Phase 3 US1: logo + colors, audited, served, tenant-isolated, Auditor-read-only.
3. **STOP and VALIDATE**: US1 independently (quickstart Scenario A).
4. Deploy/demo the MVP.

### Incremental delivery

1. Setup + Foundational → foundation ready.
2. US1 (P1) → the MVP-lite base branding → demo.
3. US2 (P1) → the accessibility-safe guarantee → demo (deliberately bad palettes are safe).
4. US3 (P1) → the console editor + live preview (fills 014's seam) → demo.
5. US4 (P2) → branding flows to certificates + emails → demo.
6. US5 (P2) → entitlement-gated white-label → demo.
7. Polish → full gate green.

### Parallel team strategy

After Foundational: one developer drives US1→US2 (the service/engine path); a second drives
US3 frontend (after the contract regen gate); a third drives US4/US5 backend seams. Each
story integrates and tests independently.

---

## Notes

- `[P]` = different files, no dependency on an incomplete task.
- `[Story]` maps a task to a user story for traceability; Setup/Foundational/Polish carry
  none.
- Every acceptance scenario (US1-AS1..AS5, US2-AS1..AS4, US3-AS1..AS4, US4-AS1..AS4,
  US5-AS1..AS4) and SC-001..SC-009 is covered by a test task (T018–T023, T031–T032,
  T036–T037, T045, T050, T053). Every spec edge case has a dedicated test EXCEPT
  "concurrent branding edits", which is covered by the standard last-validated-write-wins
  write semantics + the `version` bump in `BrandingService.upsert` (T024) — a generic DB
  write behavior with no special state-transition logic, so no separate transition test is
  warranted (there is no 409 path for branding — see contracts/errors.md §403/409/422).
- Assets are **never committed** (T008 gitignore; storage via the port).
- The engine + starter themes are single-sourced in `@repo/shared` so the server, the
  preview, the branded join page, and the themed in-call chrome never drift.
- Custom-domain provisioning is **V2** — the `whiteLabel` flag is modeled and gated, but no
  CNAME/SSL route is built (FR-016).
- **Pre-scaffolded boundary artifacts** (verified at authoring time): `schema.prisma` models +
  enums + back-relations, the `20260612110000_branding` migration, `TENANT_OWNED_MODELS`, the
  `branding:read`/`branding:manage` RBAC entries, `BRANDING_ACTIONS` + the recorder allow-list,
  the `BRAND_ASSET_*` env vars, the five branding error codes, the 015 billing-catalog
  entitlement keys (`branding.whiteLabel` + `white_label` add-on; `branding.customDomain` reserved),
  and the admin `/branding` route+nav+i18n stubs are ALREADY present. Phase 1 (T001–T007) VERIFIES
  these (fix on mismatch); do NOT recreate them or regenerate the migration.
- **Cross-module rebind = seam-owner-rebinds (the binding architecture)**: the `useExisting`
  rebind only takes effect for the consumer that resolves the token through the rebinding
  module's injector, so the rebind lives at the SEAM-OWNING module's declaration site, NOT in
  BrandingModule. A dependency-light `BrandingSeamModule` (T017a — PRISMA + API_ENV only) holds
  the resolver + the two org adapters; `NotificationsModule` and `AttendanceModule` import it and
  rebind their own port via `useExisting` (T048). This keeps the import graph acyclic
  (NotificationsModule is imported by BillingModule and so cannot import BillingModule back —
  hence `BrandingResolverService` re-derives the white-label entitlement inline, a faithful
  read-only re-derivation of 015 proven equal by the parity test T053). The branded-vs-safe-default
  tests (T045) + the composition/parity test (T053) are the proof of correct wiring.
