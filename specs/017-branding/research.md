# Phase 0 Research — Feature 017: Branding & White-Labeling

**Branch**: `017-branding` | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

This document resolves every `/speckit.clarify` focus item and every technical
unknown for feature 017, autonomously, from: the spec's own Clarifications, the
feature-specific standing decisions, the constitution (Articles I–XX), the stack
reference, and an inspection of the existing scaffold (the real seams 013/014/016
left open, the `ObjectStoragePort`/`FileObjectStoragePort` pattern, the
`EntitlementService` of 015, the RBAC matrix in `@repo/shared`, the audit recorder,
and the `@OrgScoped`/`@RequirePermission` controller convention). Each decision is
**Decision / Rationale / Alternatives considered**.

The four named clarify-focus items are R1–R4. R5–R16 cover the remaining technical
decisions surfaced by the plan.

---

## R1 — Which surfaces are brandable, which are fixed

**Decision.** Brandable participant-facing surfaces (V1): the **branded join page**
(`apps/web`, public, resolved by join token), the **themed in-call chrome** (the
parts of `apps/web/src/pages/session/*` that consume theme tokens), **emails /
notifications** (via feature 016's `NOTIFICATION_BRANDING_PORT` shell), and
**completion certificates** (via feature 013's certificate-branding seam — added
here as a `CERTIFICATE_BRANDING_PORT`, since 013 does not yet render org name/logo).
Fixed (NOT org-brandable): the **admin-console chrome** (`apps/admin` shell, owned
by 014) and operational/system pages.

**Rationale.** Matches the blueprint scope ("logo, theme colors, custom room names,
organization domain branding, email-template branding, custom join page"), the
explicit out-of-scope note ("the admin console chrome itself"), and the
feature-specific standing decision (wire 013's certificate branding + 016's
notification branding). The four surfaces are exactly the ones that left a seam
open or are participant-facing.

**Alternatives considered.** (a) Brand the admin console too — rejected: 014 owns
its chrome; reshaping it violates the build-order seam rule and the out-of-scope
note. (b) Per-meeting brandable surfaces — rejected: branding is org-scoped (R5),
no per-meeting authoring in V1.

---

## R2 — Custom domain handling (CNAME/SSL) — V1 or V2

**Decision.** **V2.** Model the `whiteLabel` boolean on `BrandingSettings` now and
gate it by entitlement; do **not** build custom-domain DNS/SSL provisioning. An org
with `whiteLabel` enabled is still served on the **default domain**. The data model
is shaped so a V2 `customDomain`/`domainStatus` attaches additively without reshape.

**Rationale.** The feature-specific standing decision states "Full white-label
(custom domain, remove default marks) is V2 — model the whiteLabel flag now, don't
build custom-domain"; the blueprint phasing lists "full white-label → V2"; the
spec's FR-016 makes this a hard requirement. Aligns with the standing decision "no
custom-domain DNS/SSL is provisioned" and "no live external sends".

**Alternatives considered.** (a) Build CNAME verification now — rejected: explicitly
deferred, and there is no live DNS/ACME integration tonight. (b) Omit the
`whiteLabel` flag until V2 — rejected: FR-015 requires the flag + its gating to
exist now so the entitlement boundary is testable.

---

## R3 — White-label entitlement gating (ties to 015) and reseller hierarchy

**Decision.** Branding is entitlement-gated by reading feature 015's
`EntitlementService.isEntitled(orgId, featureKey)`. Two feature keys are introduced
as **branding capabilities** (string keys in the plan/add-on `entitlements.features`
set, exactly the existing pattern): `branding.whiteLabel` and `branding.customDomain`
(the latter reserved for V2). **Base branding** (logo + colors + room-name pattern +
join-page config + email branding + starter theme) is **always available** (it is not
gated — every org may set base branding per plan). `whiteLabel` may be enabled
**only** when `isEntitled(orgId, 'branding.whiteLabel')` is true; otherwise the
toggle is refused **403 `BRANDING_NOT_ENTITLED`** (default-deny). This feature does
NOT define plans, prices, or the reseller commercial hierarchy (015 owns those).

**Rationale.** Feature-specific standing decision ("Branding is ENTITLEMENT-GATED
via 015 — white-label/custom-domain are higher tiers"); the spec out-of-scope note
("pricing of white-label tiers (015)"); the existing `EntitlementService` already
exposes `isEntitled(orgId, featureKey)` with default-deny for an absent key and a
safe "no subscription ⇒ empty feature set" baseline — exactly the seam to read.

**Resolution-time enforcement (FR-015 / US5-AS3).** Branding is resolved
server-authoritatively. The **stored** `whiteLabel` flag is the org's *intent*; the
**effective** white-label state is `stored.whiteLabel && isEntitled(...)`, recomputed
on every resolve. So a plan downgrade that removes the entitlement immediately stops
white-label being honored (default marks return) while base branding is retained —
no data loss, no stale state. This is why the resolver always consults 015.

**Alternatives considered.** (a) Gate base branding too — rejected: the spec and
standing decision make base branding plan-available, only white-label/custom-domain
are higher tiers. (b) Store the *effective* flag and never re-check — rejected:
violates server-authoritative resolution and breaks US5-AS3 (downgrade must take
effect on next resolve). (c) Hard-code the entitlement here — rejected: 015 owns it.

---

## R4 — Theming constraints to preserve accessibility (WCAG 2.2 AA) regardless of palette

**Decision.** The theme engine is a pure, deterministic function
`deriveAppliedTheme(palette, starterTheme?) → { tokens, adjustments[], safe }` that
lives in **`packages/shared`** (so the API resolver, the admin live preview, and the
web join page all compute the *same* applied theme from the *same* code — no drift).
The `safe` boolean is `false` when a required pair has **no** AA derivation (step 3) —
the preview route *reports* `safe:false` instead of throwing, and the save route
rejects with `BRANDING_PALETTE_UNSAFE`. It works in a perceptual color space:

1. Parse each brand color to sRGB; compute the **WCAG 2.2 relative-contrast ratio**
   for every (foreground token, background token) pair that renders text or essential
   UI on a brandable surface.
2. For any pair below the AA threshold (**4.5:1** for normal text, **3:1** for large
   text / essential UI / focus indicators), **derive** a nearest accessible value by
   monotonically adjusting **lightness** (in OKLCH/HSL) of the *applied* token —
   darkening or lightening toward the direction that increases contrast — until the
   pair meets AA, holding hue/chroma as close to the brand intent as possible.
3. If no lightness derivation can reach AA for a *required* pair (a pathological
   palette, e.g. mid-grey on mid-grey for both required directions), the save is
   **rejected** `BRANDING_PALETTE_UNSAFE` (422) with the offending color — never ship
   an inaccessible surface, never silently discard the brand.
4. The engine returns the list of **adjustments** (which brand color was clamped,
   from → to) so the configurer is **informed** (FR-006/SC-003).

The **brand intent** (chosen palette) is persisted on `BrandingSettings`; the
**applied theme** is *derived on demand* (the `AppliedTheme` is computed, not a stored
source of truth — spec Key Entities). CSS-variable design tokens are the application
mechanism on the frontend (`--brand-primary`, `--brand-on-primary`, `--brand-surface`,
`--brand-on-surface`, `--brand-accent`, `--brand-focus`, …).

**Rationale.** The feature-specific standing decision marks this **CRITICAL** ("the
theme engine MUST enforce WCAG 2.2 AA contrast regardless of the org's chosen palette
(clamp/validate colors so a bad palette can't break contrast)"); the constitution's
cross-cutting accessibility acceptance criterion; spec FR-005/FR-006/SC-002/SC-003.
Putting the engine in `@repo/shared` is the only way the *rendered* surface and the
*previewed* surface and the *server-validated* surface are provably identical (no
client claims, FR-022). Lightness adjustment in a perceptual space preserves hue
(the recognizable brand) far better than naive RGB clamping.

**Alternatives considered.** (a) Validate-only, reject any sub-AA palette — rejected:
the spec requires *clamp/derive* (honor the brand to the maximum safe extent), not a
blunt reject; reject is the *last* resort. (b) Run the engine only client-side —
rejected: violates server-authoritative resolution (FR-022) and lets a crafted client
ship an unsafe surface. (c) Use a heavy color library — rejected: a small, dependency-
light WCAG-contrast + OKLCH/HSL lightness search is sufficient, testable, and keeps
`@repo/shared` lean (no `any`, strict TS). (d) Compute contrast in HSL only —
acceptable fallback; OKLCH lightness gives more perceptually-even steps, but a pure-TS
sRGB→relative-luminance contrast check is the AA *truth* either way.

---

## R5 — Branding scope: org vs. per-practitioner / per-meeting

**Decision.** **Organization-level only** — exactly one `BrandingSettings` row per
organization (a `@unique organizationId`, the 1:1 pattern of `OrgMeetingDefaults` /
`Subscription`). The join page is org-branded. No per-practitioner or per-meeting
overrides in V1.

**Rationale.** Blueprint + standing decision describe a per-org `BrandingSettings`;
spec Assumptions ("Single branding record per organization"); acceptance criterion
"branding is scoped to the organization". Mirrors the established 1:1 org-config
models (`OrgMeetingDefaults`, `Subscription`).

**Alternatives considered.** Per-meeting branding authoring — rejected: out of scope
(spec), and would require a precedence resolver not warranted at V1.

---

## R6 — Brand-asset storage seam (logo + imagery)

**Decision.** Store brand assets via a **`BrandAssetStoragePort`** modeled exactly on
the existing `FileObjectStoragePort` / recording `ObjectStoragePort` (a `put/get/delete`
port with a `FilesystemBrandAssetStorageAdapter` dev/test default that writes
**AES-256-GCM** ciphertext at rest under an org-namespaced key
`org/<organizationId>/branding/<assetId>`; the S3-compatible AWS-Mumbai adapter is the
prod binding behind the same port — not built tonight). A new env var
`BRAND_ASSET_STORAGE_DIR` (default `.branding`, gitignored) + reuse the
encrypt-at-rest key shape (`BRAND_ASSET_ENC_KEY`, base64 32 bytes, dev-default 32 zero
bytes). Assets are **never committed** to the repo. A `BrandAsset` row holds the
storage key + content type + size + `organizationId`; serving is tenant-scoped (the
asset is fetched only within its owning org's resolve, the key is org-namespaced).

**Rationale.** Feature-specific standing decision ("Assets stored via the existing
ObjectStoragePort … never commit assets") + DPDP residency (Article IV). The two
existing object-storage ports are the proven pattern (encrypt-at-rest, traversal-safe
key path, idempotent delete). A dedicated `BrandAssetStoragePort` (rather than
overloading `FileObjectStoragePort`) keeps the file-workflow retention/scan semantics
out of branding and gives branding its own org-namespaced keyspace.

**Alternatives considered.** (a) Reuse `FileObjectStoragePort` directly — rejected: the
file port is entangled with file versioning/retention/malware-scan; a brand asset has
none of that lifecycle. (b) Store the logo as a data-URL on the row — rejected:
violates "assets in object storage, never committed/inlined" and bloats the row.

---

## R7 — Serving brand assets to participant-facing surfaces (tenant-isolated)

**Decision.** A **public, token-bounded** asset-serve endpoint:
`GET /branding/assets/:assetId` is **`@Public()`** but resolves the asset **only via
its own row → owning org** (never an org id from the client), streams the decrypted
bytes with the stored content type and a cache header. The branded **join page**
references the logo through the public branded-join-resolve payload (R8), which
returns an asset URL pointing at this endpoint. A request for an asset id that does
not exist (or belongs to another org, indistinguishable) is `404 NOT_FOUND`. The
serve path NEVER accepts or trusts an `organizationId` parameter — isolation is by
construction (the asset id is opaque + maps to exactly one org), mirroring the
public certificate-verify (token → row, no org context) pattern.

**Rationale.** The join page is public (no account, Article III) so the logo must be
fetchable without auth, but cross-tenant leakage is forbidden (FR-019/SC-004). The
013 certificate-verify precedent (lookup by opaque token, never an org id, no leak)
is the established safe shape. Edge case "asset missing/unreadable → fall back to
safe default (no logo), observable for operators" (spec) maps to: serve returns 404 →
the surface renders without a logo, the condition is logged.

**Alternatives considered.** (a) Signed access URLs like recordings — rejected:
overkill for a public org logo (which is intentionally public on the join page); the
opaque-id + own-org-resolve is sufficient and simpler. (b) Inline the logo bytes in
the resolve payload — rejected: bloats every resolve; a URL + browser cache is better.

---

## R8 — Public branded-join-page resolution (org-by-token, no org id from client)

**Decision.** Add a **`@Public()`** endpoint `POST /branding/join/resolve` that takes
the **join token** (the same token the join page already resolves), resolves it to its
meeting → owning org (server-side, reusing the 015/join-token verification path's
"token → org" mapping, NOT an org id from the client), and returns the
**effective public branding** for that org: org display name, logo asset URL (if any),
the **applied theme tokens** (R4, computed server-side), the resolved room-name label
for the meeting, the join-page config, and the **effective** `whiteLabel` (R3,
entitlement-checked). It returns the **safe default** branding when the org has none
configured (FR-017). This is the single server-authoritative source the web join page
consumes (FR-022); the web client never computes its own theme from raw brand colors.

**Rationale.** The web join page is public and must reflect org branding before/while
joining (FR-009) — but it must do so **without** the client naming an org (tenant
isolation) and **without** the client deciding the theme (server-authoritative,
FR-022). The existing public `POST /join/resolve` proves the token→meeting→org path
exists and is safe; this endpoint is its branding sibling.

**Alternatives considered.** (a) Return branding inside the existing `/join/resolve`
payload — viable, but a separate endpoint keeps 002's contract untouched (build-order:
don't reshape another feature's contract) and lets the join page fetch branding even
when the meeting-state resolve is gated. (b) A `GET /branding/public?org=<id>` —
rejected: accepting an org id from an unauthenticated client is a cross-tenant
enumeration risk and is unnecessary (the token already binds the org).

---

## R9 — Authenticated branding read/write surface + RBAC

**Decision.** Authenticated admin surface under the org-scoped console prefix,
matching the 014 `orgs/:orgId/admin/...` convention:

- `GET  /orgs/:orgId/admin/branding` — read the org's branding settings + the
  derived applied theme + any contrast adjustments + the effective white-label state.
  Permission **`branding:read`**.
- `PUT  /orgs/:orgId/admin/branding` — upsert the branding settings (palette,
  room-name pattern, email-branding fields, join-page config, starter theme,
  whiteLabel intent). Permission **`branding:manage`** (mutating + privileged →
  MFA-gated). Returns the saved settings + applied theme + adjustments.
- `POST /orgs/:orgId/admin/branding/logo` — upload a logo asset (multipart or
  base64 body per the file-upload convention; validated type/size). Permission
  **`branding:manage`**.
- `POST /orgs/:orgId/admin/branding/preview` — compute the applied theme +
  adjustments for a *candidate* palette/starter-theme **without saving** (drives the
  live preview's server-authoritative clamp display). Permission **`branding:read`**
  (a non-mutating computation).

Two new permissions are added to the `@repo/shared` RBAC matrix following the exact
established split: **`branding:read`** (Owner/Admin/Auditor — non-mutating) and
**`branding:manage`** (Owner/Admin only — in `MUTATING_PERMISSIONS` **and**
`PRIVILEGED_PERMISSIONS`, MFA-gated, like `retention:manage`/`notification:manage`).
The Auditor holds `branding:read` only (read-only invariant, Article VI / FR-020).

**Rationale.** FR-002/FR-012/FR-020/SC-006; the org-defaults and notification-template
controllers are the precedent (`@OrgScoped` + `@RequirePermission` + MFA-gated PUT +
in-tx audit). Branding configuration is a trust-relevant org compliance posture
change ⇒ privileged + MFA-gated, exactly like retention/legal-hold/notification
management. The Auditor read-only invariant is enforced by the matrix test that proves
`branding:manage ∉ Auditor` and `branding:manage ∈ MUTATING_PERMISSIONS`.

**Alternatives considered.** (a) Put branding under a top-level `/branding` namespace
— rejected: the authenticated config belongs under the org-scoped admin prefix like
every other 014 admin surface; only the *public* serve/resolve endpoints live at
`/branding/...`. (b) Reuse `org:settings:update` — rejected: branding is a distinct
capability warranting its own permission (so a future role split is possible and the
audit/permission story is precise).

---

## R10 — Per-vertical starter themes

**Decision.** Ship four system-provided starter themes — **Clinic** (THERAPY),
**Firm** (LEGAL), **School** (EDUCATION), **Studio** (FITNESS) — as a constant bundle
in **`packages/shared`** (`STARTER_THEMES`), each a palette + layout/placement hints
that is **AA-accessible by default** (verified by a test that runs each through the R4
engine and asserts zero adjustments). Adopting a starter theme seeds the org's palette
to that theme's defaults (the org then customizes within the accessibility-safe
engine). `BrandingSettings.starterTheme` records the selected starter (an enum reusing
`TemplateVertical` values + a `NONE`/custom sentinel). The verticals reuse the existing
`TemplateVertical` enum (LEGAL/THERAPY/EDUCATION/FITNESS) for consistency.

**Rationale.** Blueprint "innovative additions" (Clinic/Firm/School mode) + standing
decision (per-vertical starter themes clinic/firm/school/studio) + spec FR-007/US2-AS4.
Putting the bundle in `@repo/shared` lets both the admin editor and the resolver read
the same definitions. Reusing `TemplateVertical` keeps the four-vertical model single-
sourced (Article II niche-awareness, already encoded for templates/consent).

**Alternatives considered.** (a) Store starter themes as DB rows — rejected: they are
system-provided product law, not tenant data (spec Key Entities: "system-provided; not
org-owned"); a code constant is the right home, like the RBAC matrix. (b) A separate
`BrandingVertical` enum — rejected: duplicates `TemplateVertical`; reuse it.

---

## R11 — Custom room-name pattern

**Decision.** `BrandingSettings.roomNamePattern` is an optional string template with a
**bounded, fixed placeholder set** (the same injection-safe `{{token}}` discipline as
016's notification render: only known tokens — e.g. `{{meetingTitle}}`,
`{{orgName}}`, `{{hostName}}`, `{{date}}` — no free-form interpolation, no nested
expressions). Validated on save (`BRANDING_PATTERN_INVALID`, 422): non-empty when
present, only known tokens, bounded length. Applied wherever a room/session display
name is shown to that org's participants (the public branded-join-resolve returns the
resolved label; the in-call chrome consumes it). An empty/malformed pattern is rejected
and the prior pattern (or the safe default = the meeting title) remains in effect.

**Rationale.** Spec FR-008 + edge case ("empty or malformed pattern rejected; prior
remains"). The 016 bounded-placeholder fill is the proven injection-safe pattern in
this codebase — reuse its discipline (Article XVII boundary validation).

**Alternatives considered.** (a) Free-form template with arbitrary interpolation —
rejected: injection/PII-leak risk; the bounded map is the house rule. (b) A separate
pattern grammar — rejected: the `{{token}}` map is sufficient and consistent.

---

## R12 — Wiring feature 013's certificate-branding seam

**Decision.** 013 does **not** today render org name/logo on certificates (the
`certificate-verify.service.ts` returns a non-PII session header only; the cert has no
branding surface yet). So this feature **adds** a `CERTIFICATE_BRANDING_PORT` (a port +
default adapter returning the plain org name, mirroring the `NOTIFICATION_BRANDING_PORT`
shape) inside the **attendance module's** seam set, wires the certificate
issuance/verify presentation to read it, and **binds the real adapter from
BrandingModule** (`useExisting`) so the certificate layout carries the org's name +
logo. The certificate **identity, issuance, signing, and verification stay untouched**
(FR-011/US4-AS4) — only the *presentation/branding values* are supplied. When the org
has no branding, the port returns the safe default (org name only, no logo).

**Rationale.** Build-order rule: 013 left a branding gap; this feature fills it via a
port + `useExisting` rebind (the precise pattern 016 used for `CERTIFICATE_NOTIFICATION_PORT`
and `NOTIFICATION_BRANDING_PORT`). FR-011/US4-AS1/AS3/AS4; the spec says "wire 013's
certificate-branding seam (org name/logo on the standard certificate layout)".

**Implementation note (deferred dependency seam).** Because the certificate's visual
layout (the PDF/printable surface) is minimal today, the V1 deliverable is: (1) the
`CERTIFICATE_BRANDING_PORT` exists, (2) BrandingModule binds the real adapter, (3) the
certificate DTO/verification presentation exposes the resolved branding values
(orgName + logo URL) so the issued/verified certificate carries org branding, and (4) a
test proves branded vs. safe-default. If 013's printable certificate layout is expanded
later, it consumes the same port unchanged.

**Alternatives considered.** (a) Reshape 013's certificate service to read
`BrandingSettings` directly — rejected: creates a cyclic/over-coupled dependency and
violates the seam discipline; a port + `useExisting` keeps the graph acyclic
(consumer → BrandingModule). (b) Skip certificate branding in V1 — rejected: it is an
explicit build-order obligation (FR-011) and a P2 user story (US4).

---

## R13 — Driving feature 016's notification-branding shell

**Decision.** 016 already declares `NOTIFICATION_BRANDING_PORT` with a
`DefaultNotificationBrandingAdapter` returning `{ organizationName }`. This feature:
(1) **extends the `NotificationBranding` interface additively** with optional brand
fields (`logoUrl?`, `primaryColor?`, `onPrimaryColor?`, `footerText?`,
`whiteLabel?`) — additive so 016's render path is unaffected, (2) provides a real
`OrgBrandingNotificationAdapter` in BrandingModule that resolves the org's
`BrandingSettings` + applied theme + effective white-label and returns the brand
fields, and (3) **rebinds `NOTIFICATION_BRANDING_PORT` via `useExisting`** by importing
`NotificationsModule` into `BrandingModule`. The render/delivery flow that consumes the
shell (wiring the brand fields into the email shell content) is completed here as the
seam-fill; 016 still **owns delivery** and never sends live (NO-LIVE-SEND switch). Safe
default (org name only) when no branding configured.

**Rationale.** Spec FR-010/US4-AS2/AS3; the feature-specific standing decision ("drives
016's notification-branding port (email branding)"). The `useExisting` rebind from a
consumer module is the exact pattern documented in `notifications.module.ts`
("017 will repoint the binding later; the interface is unchanged"). The interface
extension is additive (all new fields optional) so 016's existing default + render code
stays valid.

**Alternatives considered.** (a) Have 016 import BrandingModule — rejected: reverses
the acyclic graph (NotificationsModule must stay import-free of consumers, per its own
doc); BrandingModule must import NotificationsModule and rebind. (b) Add a brand-new
port instead of extending — rejected: 016 already reserved this exact port for 017.

---

## R14 — Filling feature 014's admin branding seam-stub (editor + live preview)

**Decision.** Replace the `apps/admin/src/pages/branding/index.tsx` placeholder with a
real editor (RHF + Zod, react-i18next, TanStack Query over `@repo/api-client`): logo
upload, palette picker, starter-theme selector, room-name pattern input, email-branding
fields, join-page config, and a **live preview** of the branded surfaces. The preview
calls `POST .../branding/preview` (server-authoritative clamp) **and** runs the same
`@repo/shared` engine client-side for instant feedback (the two agree by construction —
R4), surfacing any contrast adjustment to the configurer (FR-006/FR-013). The console
**shell is unchanged** (the nav link + the route already exist from 014); only the page
body is populated (FR-012/SC-009). A new `use-branding.ts` hook wraps the generated
client calls; MSW handlers (generated from OpenAPI) mock branding fetch/save for the
component tests (Article XX).

**Rationale.** Build-order obligation (fill 014's stub without reshaping the console);
spec FR-012/FR-013/US3; the existing admin pages (settings/retention/notifications) are
the precedent for RHF+Zod+TanStack-Query+MSW editors. The branding nav entry +
`/branding` route + `branding.*` i18n keys already exist (verified) — only the page
body changes.

**Alternatives considered.** (a) Server-only preview (no client engine) — rejected:
a network round-trip per keystroke is poor UX; the shared engine gives instant preview
and the server preview is the authoritative confirmation. (b) New nav/shell — rejected:
violates "console shell unchanged".

---

## R15 — Audit events for branding changes

**Decision.** Every branding create/update emits an attributed, hash-chained audit
event **in the same transaction** as the write (the `OrgDefaultsService` pattern —
a failed audit rolls back the write, no unaudited path). New event types under a
`branding.*` namespace via a `BrandingEvents` builder (mirroring `AdminEvents`):
`branding.settings.updated` (with changed-field old/new), `branding.logo.uploaded`,
`branding.starter_theme.adopted`, `branding.white_label.toggled` (old/new + effective),
`branding.palette.clamped` (informational, when the engine adjusted a color on save).
Actor, action, target (orgId), timestamp, before/after, correlation id — Article XIV.

**Rationale.** Spec FR-018/SC-006; Article XIV; the `OrgDefaultsService.update`
in-tx-audit + `diff()` old/new is the established house pattern. The audit recorder
(009) is the live hash-chained store — reused, not redefined.

**Alternatives considered.** Audit-after-commit — rejected: leaves an unaudited window
on a crash between write and audit; in-tx is the house invariant.

---

## R16 — Asset upload limits + boundary validation

**Decision.** Logo/imagery uploads are limited to **web-safe image types**
(`image/png`, `image/jpeg`, `image/svg+xml`, `image/webp`) and a **reasonable max size**
(default **2 MiB**, env `BRAND_ASSET_MAX_SIZE_BYTES`). SVG is accepted but **sanitized**
on upload (strip `<script>`, event handlers, external entities) since an SVG logo is
served to public surfaces (XSS guard). A non-conforming upload is rejected
**`BRAND_ASSET_TYPE_NOT_ALLOWED`** (422) / **`BRAND_ASSET_TOO_LARGE`** (422) **without
altering existing branding** (FR-004/edge case). All inputs validated at the boundary
(class-validator DTOs + the bounded color/pattern validation) before business logic
(Article XVII).

**Rationale.** Spec FR-004/FR-021 + Assumptions ("common web-safe image types,
reasonable max ~few MB"); the file-workflow `FILE_TYPE_NOT_ALLOWED`/`FILE_TOO_LARGE`
422 precedent. SVG sanitization is required because the asset is rendered on a public,
unauthenticated page.

**Alternatives considered.** (a) Reject SVG entirely — viable and simplest, but SVG
logos are common and crisp; accept-with-sanitization is the better product call and is
recorded as the decision (if sanitization proves heavy, fall back to PNG/JPEG/WebP only,
recorded under Assumptions). (b) No size limit — rejected: DoS/storage risk; a 2 MiB
ceiling is ample for a logo.

---

## Cross-cutting confirmations

- **Tenant isolation (Article VII).** New models (`BrandingSettings`, `BrandAsset`)
  are added to `TENANT_OWNED_MODELS`; every authenticated read/write goes through
  `TenantPrismaService` (foreign org ⇒ NOT_FOUND by construction). Public serve/resolve
  resolve the org from an opaque asset id / join token, never from a client-supplied
  org id (R7/R8). Asset keys are org-namespaced.
- **Contract-first / generated clients (Articles XI/XIX/XX).** All endpoints are
  `@nestjs/swagger`-annotated DTOs → OpenAPI 3.1 → `@repo/api-client` regenerated;
  frontends consume the generated client only; MSW handlers from the contract.
- **i18n (Article II / cross-cutting).** All new user-facing strings (editor, preview,
  contrast-adjustment notices, errors) are en+hi i18n keys.
- **Server-authoritative (FR-022).** The applied theme + effective white-label are
  always computed server-side from saved settings + the 015 entitlement answer.
- **No live external effects (standing decisions).** No live email sends (016's
  NO-LIVE-SEND), no live S3 (filesystem-fallback adapter), no DNS/SSL provisioning.
