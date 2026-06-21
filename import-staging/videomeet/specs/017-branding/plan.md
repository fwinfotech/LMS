# Implementation Plan: Branding & White-Labeling

**Branch**: `017-branding` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/017-branding/spec.md`

## Summary

Feature 017 owns the **per-organization branding record** (`BrandingSettings` + the
`BrandAsset` it references) and **drives the participant-facing surfaces that earlier
features left open** from it: the branded **join page** (apps/web), the **themed
in-call chrome**, **emails/notifications** (feature 016's brandable shell), and
**completion certificates** (feature 013's certificate layout). The headline
correctness guarantee is an **accessibility-safe theme engine** — a pure
`@repo/shared` function `deriveAppliedTheme(palette)` that enforces **WCAG 2.2 AA
contrast regardless of the org's chosen palette** by validating and clamping/deriving
the *applied* color tokens (and informing the configurer), rejecting only the
pathological palette that has no AA derivation. Branding is **entitlement-gated** via
feature 015 (`branding.whiteLabel` is a higher-tier capability; base branding is
always available), **tenant-isolated** by construction, **audited** in-transaction
(feature 009), and surfaced over the **single OpenAPI contract** consumed by the
generated client only. White-label is **modeled now** (the `whiteLabel` flag, gated);
**custom-domain provisioning is V2** (not built). The work **fills feature 014's admin
branding seam-stub** with a real editor + live preview, **rebinds feature 016's
`NOTIFICATION_BRANDING_PORT`**, and **adds + binds a `CERTIFICATE_BRANDING_PORT`** for
feature 013 — without reshaping those features.

Technical approach is fully derived in [research.md](./research.md) (R1–R16),
[data-model.md](./data-model.md), and [contracts/](./contracts/).

## Technical Context

**Language/Version**: TypeScript 5.9 (strict, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `noImplicitOverride`, `useUnknownInCatchVariables`,
`verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS, ESM (NodeNext).

**Primary Dependencies**: NestJS 11 (ESM) on the API; Prisma 7.8 + `@prisma/adapter-pg`
(PostgreSQL 17); `@nestjs/swagger` → OpenAPI 3.1; `class-validator`/`class-transformer`
+ Zod at boundaries; React 19 + Vite + React Router v7 + TanStack Query v5 + RHF + Zod
+ react-i18next (apps/admin editor, apps/web join page); `@repo/api-client`
(openapi-typescript + openapi-fetch); MSW for contract-driven mocks. The theme engine
is dependency-light pure TS in `@repo/shared` (sRGB→relative-luminance WCAG contrast +
HSL/OKLCH lightness search — no heavy color lib).

**Storage**: PostgreSQL via Prisma — two new tenant-owned models (`BrandingSettings`
1:1 per org; `BrandAsset`). Brand asset **bytes** live behind a new
`BrandAssetStoragePort` (filesystem-fallback adapter in dev/tests, AES-256-GCM at
rest, org-namespaced key; S3-compatible AWS-Mumbai prod binding — not built tonight),
mirroring the existing recording/file object-storage ports. **Assets never committed.**

**Testing**: Vitest 4 (apps/api integration: unplugin-swc + `.swcrc` decorator
metadata; DB-hitting against the dev Postgres at `localhost:5434`). Vitest +
@testing-library/react for apps/admin (editor) and apps/web (join page). MSW handlers
generated from the OpenAPI contract. Pure-engine unit tests in `@repo/shared`.

**Target Platform**: Linux/container API in AWS Mumbai (DPDP residency); evergreen
browsers for the React SPAs.

**Project Type**: Web (monorepo: NestJS API + two React SPAs + shared/database/
api-client packages). Matches the existing scaffold exactly.

**Performance Goals**: Branding read/resolve is a single-row read + a pure
theme-derivation (sub-ms); the public join-resolve adds one token verification +
one entitlement resolve (already O(few queries) in 015). No N+1; the asset serve
streams from object storage.

**Constraints**: WCAG 2.2 AA on every participant-facing surface (engine-enforced, not
palette-hoped); tenant isolation by construction; server-authoritative theming; no
live external effects (no live email sends — 016 NO-LIVE-SEND; no live S3 —
filesystem fallback; no DNS/SSL provisioning).

**Scale/Scope**: One branding record per org; four system starter themes; two new
permissions; ~4 HTTP routes (2 admin config, 1 admin preview, 1 public resolve) + 1
public asset-serve + 1 admin logo-upload (the **logo is the only V1 upload**; the
`BrandAsset.kind=BACKGROUND` value + `joinPageConfig.backgroundAssetId` are modeled-now/
upload-deferred — no background-upload route in V1, per spec *Out of Scope*); two seam
rebinds (013/016); one new admin editor page (replacing the stub) + one branded
join-page enhancement.

## Constitution Check

*GATE: evaluated before Phase 0 and re-confirmed after Phase 1 design. All articles
PASS; no exceptions required (Complexity Tracking empty).*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by Default** | PASS | Branding never weakens security: it cannot disable waiting rooms/locks/audit. White-label is opt-in, entitlement-gated, and audited; SVG assets are sanitized before public serve (XSS guard). |
| **II — Niche-Aware UX** | PASS | Per-vertical starter themes (Clinic/Firm/School/Studio) reuse `TemplateVertical`; the editor's recommended values adapt to the org's vertical. |
| **III — Low-Friction Joining** | PASS | The branded join page is `@Public()`, display-name-only join unchanged (002/003); branding adds no join step — it only restyles. |
| **IV — Compliance Posture First** | PASS | Assets in in-region object storage (DPDP residency), never committed; the public resolve is data-minimized (no org id, no internal fields). |
| **V — Workflow Over Feature Bloat** | PASS | Branding helps a specialist *deliver* a session under their own brand and present trustworthy certificates/emails — a named blueprint capability, not bloat. |
| **VI — Least Privilege & Separation of Duties** | PASS | New `branding:read` (Owner/Admin/Auditor) + `branding:manage` (Owner/Admin only, in MUTATING_+PRIVILEGED_PERMISSIONS). Auditor read-only invariant proven by the matrix test. Default-deny on every gate. |
| **VII — Multi-Tenant Isolation** | PASS | Both models in `TENANT_OWNED_MODELS`; authenticated access via `TenantPrismaService` (foreign org → 404). Public serve/resolve resolve the org from an opaque asset id / join token, never a client org id; asset keys org-namespaced. |
| **VIII — Privacy & Consent First-Class** | PASS (N/A-direct) | Branding processes no personal data of data principals; brand assets are org property. No new consent surface; lawful basis = org's own configuration. |
| **IX — Data Minimization & Retention** | PASS | The public payload carries only render-needed fields. Branding config is mutable org config (no special retention class); assets follow the object-storage seam. |
| **X — Server-Authoritative Scheduling** | PASS (N/A) | No time-based firing in this feature. (No scheduler/sweeper added.) |
| **XI — Contract-First API** | PASS | All endpoints are `@nestjs/swagger` DTOs → OpenAPI 3.1 → regenerated `@repo/api-client`. |
| **XII — Idempotency & Safe Retries** | PASS | Settings PUT is an idempotent upsert (last-validated-write-wins); logo upload creates an asset (re-upload = new asset, old retained); no invalid state machine (→ no 409). |
| **XIII — Observability** | PASS | Correlation id flows through every write + the audit event; no `console.log`; the missing-asset condition is logged structured for operators. |
| **XIV — Tamper-Evident Audit** | PASS | Every branding create/update emits a hash-chained 009 audit event **in the same transaction** (a failed audit rolls back the write). |
| **XV — Tests Are Mandatory** | PASS | API integration tests per acceptance scenario incl. negatives (denied write, unsafe palette, not-entitled white-label, cross-tenant); the engine has exhaustive unit tests (incl. deliberately sub-AA palettes); admin/web component tests over MSW. |
| **XVI — Reproducible Migrations & Builds** | PASS | Additive migration `20260612110000_branding`; no rewrite of other models; no migrations-extra change. |
| **XVII — Type Safety & Boundary Validation** | PASS | Strict TS, no `any`; class-validator DTOs + Zod at boundaries; palette/pattern/asset validated before business logic; SVG sanitized. |
| **XVIII — Quality Gates** | PASS | `pnpm -r typecheck && lint && build` + sequential `test`; contract regen after API change. |
| **XIX — Generated Clients Only** | PASS | apps/admin + apps/web consume `@repo/api-client` only; no bespoke fetch. |
| **XX — Frontend Testing & Contract-Driven Mocks** | PASS | Editor + join-page component tests; HTTP mocked from the OpenAPI contract via MSW (single mock layer). |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) is the feature's central engine-enforced
guarantee; i18n (en+hi) for all new strings; default-deny on every authorization +
entitlement gate.

**Post-design re-check**: the Phase 1 design (data-model + contracts) introduces no new
violation — the two models are tenant-owned and additive; the engine is pure and shared;
the seams are rebound via `useExisting` (acyclic graph). Gate remains GREEN.

## Deferred dependencies (seams; build-order rule)

This feature is the **owner** of branding; it has no forward dependency on a
higher-numbered feature. Its cross-feature work is **filling seams earlier features
left open** and **reading** an established seam:

- **Reads feature 015 (`EntitlementService`, already built)** — `isEntitled(org,
  'branding.whiteLabel')` gates white-label. The two branding feature keys
  (`branding.whiteLabel`, `branding.customDomain`-reserved) are added to the **015-owned**
  plan/add-on catalog `entitlements.features` arrays (free-form strings; no 015 schema
  change). This feature only reads.
- **Fills feature 014's admin branding seam-stub** — replaces
  `apps/admin/src/pages/branding/index.tsx` (the placeholder) with the real editor;
  the console **shell, nav link, and `/branding` route are unchanged** (already present
  from 014).
- **Rebinds feature 016's `NOTIFICATION_BRANDING_PORT`** — `BrandingModule` imports
  `NotificationsModule` and rebinds the port via `useExisting` to a real
  `OrgBrandingNotificationAdapter`; the `NotificationBranding` interface is **extended
  additively** (optional brand fields). 016 still owns delivery (NO-LIVE-SEND).
- **Adds + binds a `CERTIFICATE_BRANDING_PORT` for feature 013** — 013 has no
  certificate-branding seam today, so this feature **adds** the port (+ a safe-default
  adapter) in the attendance module's seam set and binds the real adapter from
  `BrandingModule` via `useExisting`; the certificate presentation carries org
  name+logo. 013 still owns issuance/identity/verification (untouched).

No PORT/stub is *consumed* with a no-op default here (this feature is downstream of
everything it touches); the seams above are *filled*, with a test proving the earlier
feature now flows through the real binding (branded vs. safe-default).

## Project Structure

### Documentation (this feature)

```text
specs/017-branding/
├── plan.md              # This file
├── research.md          # Phase 0 — R1–R16 decisions
├── data-model.md        # Phase 1 — Prisma additions
├── quickstart.md        # Phase 1 — local validation guide
├── contracts/           # Phase 1 — endpoint + seam contracts
│   ├── README.md
│   ├── branding-settings.md
│   ├── branding-assets.md
│   ├── branding-preview.md
│   ├── branding-public.md
│   └── errors.md
└── tasks.md             # Phase 2 (/speckit.tasks — NOT created here)
```

### Source Code (repository root) — additive, matching the existing scaffold

```text
packages/database/
├── prisma/schema.prisma                         # + BrandingSettings, BrandAsset, 2 enums, Organization back-relations
├── prisma/migrations/20260612110000_branding/   # additive migration
└── src/tenant.ts                                 # + 'BrandingSettings', 'BrandAsset' in TENANT_OWNED_MODELS

packages/shared/src/
├── rbac.ts                                       # + branding:read / branding:manage (matrix, MUTATING_, PRIVILEGED_)
├── theme-engine.ts (new)                         # deriveAppliedTheme(palette) — pure WCAG 2.2 AA engine
├── theme-engine.test.ts (new)                    # AA proof incl. deliberately sub-AA palettes
├── starter-themes.ts (new)                       # STARTER_THEMES (Clinic/Firm/School/Studio), AA-by-default
└── index.ts                                      # re-export engine + starter themes + types

apps/api/src/branding/ (new module)
├── branding.module.ts                            # imports NotificationsModule + AttendanceModule (rebinds) + Billing/Audit/Rbac/Auth
├── branding.controller.ts                        # GET/PUT /orgs/:orgId/admin/branding, POST .../preview
├── branding-asset.controller.ts                  # POST .../branding/logo ; GET /branding/assets/:assetId (public)
├── branding-public.controller.ts                 # POST /branding/join/resolve (public)
├── branding.service.ts                           # read/upsert + derive + entitlement + in-tx audit
├── branding-resolver.service.ts                  # effective public branding (org from token/asset)
├── brand-asset-storage.port.ts                   # port + FilesystemBrandAssetStorageAdapter (enc-at-rest)
├── branding-events.ts                            # BrandingEvents audit builder (branding.* )
├── adapters/
│   ├── org-branding-notification.adapter.ts      # binds 016 NOTIFICATION_BRANDING_PORT (useExisting)
│   └── org-certificate-branding.adapter.ts       # binds 013 CERTIFICATE_BRANDING_PORT (useExisting)
└── dto/branding.dto.ts                           # class-validator DTOs + @ApiProperty

apps/api/src/attendance/
└── certificate-branding.port.ts (new)            # CERTIFICATE_BRANDING_PORT + default adapter (013 seam, owned-by-013-module, filled by 017)

apps/api/src/notifications/ports/notification-branding.port.ts  # interface extended additively (optional brand fields)

apps/api/src/config/env.ts                        # + BRAND_ASSET_STORAGE_DIR, BRAND_ASSET_ENC_KEY, BRAND_ASSET_MAX_SIZE_BYTES
apps/api/src/common/error-codes.ts                # + 5 new branding codes
apps/api/src/app.module.ts                        # register BrandingModule

apps/admin/src/
├── hooks/use-branding.ts (new)                   # TanStack Query over @repo/api-client
├── pages/branding/index.tsx                      # REPLACE the stub with the real editor + live preview
├── pages/branding/branding.test.tsx              # editor + preview + clamp + denial tests (MSW)
└── locales/en.ts, hi.ts                          # branding.* keys (extend the existing stub keys)

apps/web/src/
├── hooks/use-branding.ts (new)                   # public branded-join-resolve via @repo/api-client
├── pages/join/index.tsx                          # apply appliedTheme tokens + logo (branded join page)
├── pages/session/room.tsx                        # wrap the in-call chrome entry in BrandThemeProvider (themed in-call chrome — FR-002/FR-009/SC-001; there is NO session/index.tsx — room.tsx is the session shell entry)
├── components/brand-theme-provider.tsx (new)     # set CSS variables from appliedTheme.tokens (consumed by join page AND in-call chrome)
├── locales/en.ts, hi.ts                          # branding.* join-page keys (extend the existing keys)
└── pages/join/join.test.tsx                      # branded vs safe-default render tests (MSW)

packages/api-client/src/schema.ts                 # regenerated from OpenAPI (committed)
```

**Structure Decision**: Reuse the existing monorepo layout verbatim. A new
`apps/api/src/branding` Nest module (the 014/015/016 module shape) owns the API
surface and the two seam-rebinding adapters. The accessibility-safe engine + starter
themes live in `packages/shared` so the API resolver, the admin live preview, and the
web join page compute an **identical** applied theme (the only way to honor
server-authoritative + instant-preview without drift). The admin branding **page body**
is replaced (the stub) while the console shell/nav/route from 014 are untouched. The
web join page **and the themed in-call chrome** (`apps/web/src/pages/session/*`) both
consume the shared `BrandThemeProvider` (the same CSS-variable token set), so every V1
participant-facing surface in `apps/web` reflects the org's branding (SC-001). No new
app, no new package.

## Complexity Tracking

> No constitution violations — this section is intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| — | — | — |
