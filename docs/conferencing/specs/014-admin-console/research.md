# Phase 0 Research — Admin Console (014)

**Feature**: 014-admin-console | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)

This file resolves every `/speckit.clarify` focus item and every technical
unknown the plan raised, recording the **decision**, the **rationale**, and the
**alternatives considered**. All decisions were made autonomously (overnight
mode) from the constitution (Articles I–XX), the product blueprint (§15, shared
context §3), the feature-specific standing decisions, and — decisively — the
**existing scaffold** (the five retention ports, the audit `AuditPort`/SUPPORT
redaction profile, the RBAC matrix, the meeting-defaults precedence engine), all
of which already anticipate feature 014. The spec's own Clarifications (C1–C8)
fix the *behavior*; this file fixes the *implementation seam* for each.

The governing principle: **014 OWNS the new org-administration capabilities and
FILLS the seams earlier features left; it does not rebuild what it composes, and
it changes no seam interface.** Every choice below is the minimal, scaffold-
consistent way to do that.

---

## A. Clarify-focus decisions (spec C1–C8 → implementation seam)

### R1 — Which settings are org-wide defaults vs per-meeting overridable, and precedence (spec C1)

- **Decision**: 014 introduces a new owned model **`OrgMeetingDefaults`** (one
  row per organization) holding the org-default meeting settings —
  `admissionPolicy`, `recordingDefault`, `layoutMode`, `chatEnabled`,
  `screenSharePolicy`, `reminderOffsetsMinutes` (the supported meeting defaults).
  It sits at the **bottom** of the precedence chain
  **per-meeting override > template default (011) > organization default**. The
  seam point is feature 011's `MeetingTemplateResolver` (which today returns the
  hard-coded `PLAIN_ORG_DEFAULTS` constant for the `templateId === null` path and
  as the base a template refines): 014 supplies an **`OrgDefaultsPort`**
  (`defaultsFor(organizationId) → ResolvedTemplateConfig`-shaped) that the
  resolver consults to obtain the org row instead of the static constant. When no
  org row exists, the port returns the **env-backed safe baseline** (the current
  `PLAIN_ORG_DEFAULTS` values + the env `CHAT_*`/reminder defaults), so behavior
  is unchanged until an Admin sets a value. The meeting's resolved value is
  snapshotted into `Meeting.appliedTemplateConfig` at creation (existing field),
  so an org-default change is **not retroactive** (FR-006).
- **Rationale**: `Meeting` already has `admissionPolicy`/`recordingDefault`/
  `layoutMode` columns with hard-coded `@default`s, and `meetings.service.ts`
  resolves them via `MeetingTemplatePort.resolve()` then applies per-meeting DTO
  overrides — the three-layer precedence is **already built**; only the bottom
  (org) layer is a static constant today. Replacing that constant with an
  org-configurable row is the smallest change that fills the layer, and it keeps
  `meetings.service.ts` and the port interface **unchanged** (Article XI). The
  env values remain the platform fallback (the documented "safe default").
- **Alternatives considered**:
  - *Columns on `Organization`*: rejected — the defaults are a cohesive,
    growing config object (chat/share/reminder will expand); a dedicated 1:1
    model keeps `Organization` from becoming a settings dumping ground and gives
    a clean audit target (`targetType: 'OrgMeetingDefaults'`).
  - *Resolve org defaults inside `meetings.service.ts`*: rejected — that module
    is owned by 002 and must stay unchanged; the resolver (011) is the
    established seam where defaults already compose.
  - *A generic key/value settings table*: rejected — loses type safety (Article
    XVII) and validation; an explicit typed row is testable and bounded.

### R2 — Support role's exact visibility / redaction boundary (spec C2)

- **Decision**: Reuse feature 009's **SUPPORT redaction profile verbatim**. The
  diagnostics surface is a set of **read-only** endpoints that (a) compute
  operational health from existing signals and (b) compose the existing
  **009 session timeline** rendered through `resolveRedactionProfile(request,
  'support')` → the `redactEventForViewer(view, 'support')` pure function, which
  strips content-bearing keys (message bodies, file contents, recording media)
  at the **serialization layer** and is **default-deny** on unknown content keys.
  "Support" remains a **profile/permission**, never a 7th role (the six-role
  model is fixed, Article VI). A new permission **`diagnostics:read`** is added
  and granted to Owner/Admin/Auditor (the existing `audit:read` holders), so the
  console can render the metadata-only diagnostics view today, server-enforced;
  the diagnostics endpoints force the support profile regardless of the caller's
  role (a support request only ever redacts MORE).
- **Rationale**: 009 already established (its `audit-redaction.ts` /
  `audit-profile.ts`) that support is a profile that shows metadata but never
  bodies/files/media, enforced at serialization, default-deny. The spec
  (C2/FR-017/FR-019) explicitly says "reuse the 009 SUPPORT profile." Reusing the
  exact pure function keeps **one** redaction model and makes the negative tests
  (crafted request for a redacted field) reuse 009's proven enforcement.
- **Alternatives considered**:
  - *A new redaction module for diagnostics*: rejected — two redaction code
    paths drift; the spec mandates reuse.
  - *A dedicated SUPPORT role*: rejected — violates the fixed six-role model
    (Article VI) and the spec's explicit "not a 7th role."
  - *Gate diagnostics behind `audit:read` only (no new permission)*: viable, but
    a named `diagnostics:read` makes the console's support section independently
    grantable and documents intent; it is added as a **read** permission (never
    in `MUTATING_PERMISSIONS`), preserving the Auditor read-only invariant.

### R3 — Health score & compliance-readiness definitions (inputs, thresholds) (spec C3)

- **Decision**: Both are **server-computed read views** (no stored config). The
  **compliance-readiness checklist** is a fixed set of named checks, each →
  `{ id, status: 'PASS' | 'ATTENTION', explanationKey, remediationSection }`:
  1. `retention.configured` — every data class has a retention value set (or the
     safe default is explicitly acknowledged) → ATTENTION if any class is unset.
  2. `consent.policy.current` — a current (non-lapsed) consent policy exists
     (composes 012 `ConsentPolicy`/`ConsentPolicyVersion`).
  3. `mfa.privileged.enforced` — all Owner/Admin members have MFA enabled
     (composes 001 `Account.mfaState` / membership role).
  4. `audit.trail.intact` — composes **feature 009's chain-verification result**
     (`AuditChainService`); a detected break → ATTENTION (FR-023).
  5. `legalhold.available` — legal-hold administration is reachable (always PASS
     once 014 ships; modeled as a check so the checklist is complete).
  6. `waitingroom.default.safe` — the org default admission policy is the safe
     `WAITING_ROOM` (ATTENTION if changed to `OPEN`).
  The **health score** is a server-side derived 0–100 summary = a weighted roll-up
  of the checklist pass-ratio plus a recent-operational-health signal
  (the `ServiceHealthReader` composition), bucketed into a `band` (`GOOD`/`FAIR`/`AT_RISK`) so the UI
  never conveys status by color alone (WCAG, FR-032). The **default-deny on
  "compliant"** rule (FR-023): an unavailable/unconfirmed signal yields
  **ATTENTION**, never a false PASS. The exact numeric weights live in a single
  pure `computeHealthScore()` function (implementation choice per spec C3); the
  spec fixes the inputs, the PASS/ATTENTION semantics, the default-deny rule, and
  server-side computation.
- **Rationale**: spec C3 explicitly leaves weights/thresholds to the plan while
  fixing inputs + semantics + server-side + default-deny. Composing the 009
  verification result (not re-verifying) honors the build order (009 owns chain
  integrity). A pure compute function is unit-testable for the well-configured /
  degraded / incomplete-signal cases (SC-009).
- **Alternatives considered**:
  - *Store the score/checklist*: rejected — they are derived summaries (Key
    Entities: "composed read view, not stored config"); storing risks staleness
    and a client-supplied value (FR-021 forbids).
  - *Client-side computation*: rejected — FR-021/FR-022 require server-side.
  - *ML/trend scoring*: rejected — analytics/trends are feature 018 (spec C8);
    this is a current-posture roll-up.

### R4 — Retention-policy granularity per data class (spec C4)

- **Decision**: 014 introduces a new owned model **`RetentionPolicy`** with one
  row per **(organizationId, dataClass)** where `dataClass ∈ { CHAT, RECORDING,
  FILE, ATTENDANCE, AUDIT_LOG }`. A row stores the org-configured retention as a
  bounded integer **`retentionDays`** (or a sentinel **`retain`** mode for the
  audit log), `mode ∈ { DAYS, RETAIN }`, plus `updatedByAccountId`/`updatedAt`.
  014 provides **real adapters** that **replace the safe-default bindings** of the
  five existing ports **without changing their interfaces**:
  | Port (owner) | Method (frozen) | 014 adapter reads | Returns |
  |---|---|---|---|
  | `RETENTION_POLICY_PORT` (chat/006) | `retentionFor({meetingId, meetingEndedAt})` | org CHAT row | `{ retainUntil: endedAt + days, legalHold }` |
  | `RECORDING_RETENTION_POLICY_PORT` (008) | `policyFor({meetingId, meetingEndedAt, vertical})` | org RECORDING row | `{ retainUntil, legalHold }` |
  | `FILE_RETENTION_POLICY_PORT` (010) | `policyFor(fileId)` | org FILE row | `{ retainUntil, legalHold }` |
  | `ATTENDANCE_RETENTION_PORT` (013) | `policyFor({organizationId, meetingId})` | org ATTENDANCE row | `{ retainUntil, legalHold }` |
  | `AUDIT_RETENTION_PORT` (009) | `policyForAuditLog(organizationId)` | org AUDIT_LOG row | `{ retain: true \| {until}, legalHold }` |
  Each adapter falls back to the **same env-backed safe default** the current
  adapter returns when no org row exists (so unconfigured behavior is identical).
  Defaults favor the **shortest defensible** window per class; the **audit log
  defaults to `RETAIN`**. Values are **validated against platform bounds**
  (per-class min/max in env, e.g. chat 1–3650 days) and an out-of-bounds value is
  **rejected** (FR-010). The **enforcement sweeps stay owned** by each feature
  (Article X) — 014 supplies the value, not the sweeper.
- **Rationale**: the five ports exist in the codebase **with exactly this shape**
  and are documented "when 014 lands it REPLACES the binding without an interface
  change." Each consuming service (recording finalize, chat retention-maintenance,
  file finalize) already **snapshots** the port's `{retainUntil, legalHold}` onto
  the row's `retentionDueAt`/`legalHold` columns, and the sweeper reads those
  columns — so swapping the adapter makes the org value flow through with **zero**
  sweeper/interface change (SC-004 "same port, replaced binding"). A single
  per-(org, dataClass) row table is the minimal owned store.
- **Alternatives considered**:
  - *Five separate per-feature settings tables*: rejected — duplicative; one
    `RetentionPolicy` table with a `dataClass` discriminator is cohesive and gives
    each adapter a uniform read.
  - *Reuse env values only (no per-org)*: rejected — the spec/Article IX require
    **organization-configurable** retention; env is the fallback, not the store.
  - *Change the port signatures to pass the org row*: rejected — interfaces are
    frozen (the recorded build-order obligation); the adapter resolves the org
    internally (chat/attendance ports carry the meeting/org; file/recording
    adapters resolve org via the row's `organizationId`).

### R4b — Legal-hold state & administration (spec C4/C5; FR-012…FR-015)

- **Decision**: 014 introduces a new owned model **`LegalHold`** keyed by
  **(organizationId, dataClass, scopeType, scopeId)** with `placedByAccountId`,
  `placedAt`, `liftedByAccountId?`, `liftedAt?`, `reason?`, and an `active`
  computed/`status` field. Scope granularity (MVP): **per-meeting/session** for
  chat, recordings, and attendance (a session-level hold covers all of that
  session's held data), and **per-file** for files (files are not session-bound).
  **Honoring path** — two complementary mechanisms, matching how each feature's
  sweep consumes the flag:
  - **chat / recording / file** already carry a per-row `legalHold` Boolean the
    sweeper reads directly. Placing a hold is an **admin write** that flips that
    column to `true` for the in-scope rows (and records the `LegalHold` row +
    audit); lifting flips it back to `false` (subject to no other active hold) and
    lets the next sweep delete if retention has elapsed. The retention adapters
    also return `legalHold: true` so a *future* (re-)snapshot keeps the hold.
  - **attendance** has **no** per-row column and the port's safe default is
    "never due" (evidence retained). The `ATTENDANCE_RETENTION_PORT` adapter
    returns `legalHold` from the `LegalHold` table for (org, meeting); because
    attendance is never auto-deleted by default, the hold is honored by
    construction and recorded for audit/completeness.
  - **audit log** is append-only + "retain" default; the `AUDIT_RETENTION_PORT`
    adapter returns `legalHold` so the trail stays hold-aware (FR-015). No
    audit-deletion automation exists tonight (deferred), so a hold simply
    reinforces "never delete."
  **Precedence**: hold **wins while active** (FR-014). Placement/lift are
  **audited** and **org-scoped**.
- **Rationale**: the per-row `legalHold` columns on `ChatMessage`/`Recording`/
  `File` already exist and the sweepers already exclude held rows — so the admin
  write that flips them is the direct, tested honoring path. Attendance's
  "never-due" default means a hold needs no column to be honored. A dedicated
  `LegalHold` table gives the **administration** (place/lift history, reason,
  actor) the columns alone cannot, and is the single audit target.
- **Alternatives considered**:
  - *Add a `legalHold` column to `AttendanceRecord`*: deferred/unnecessary for
    MVP — attendance is never auto-deleted, so the table-backed adapter suffices;
    adding a column later is additive if attendance retention ever shortens.
  - *Hold state lives only in the columns (no table)*: rejected — loses the
    place/lift audit trail, the reason, and the lift-eligibility re-check; and
    attendance/audit have no column.
  - *Hold suppresses by making the retention adapter return `retainUntil:null`*:
    rejected for chat/recording/file — their sweepers read the row column, not a
    live port call, so the column must be flipped; the adapter return is the
    secondary (re-snapshot) guarantee.

### R5 — Composition vs rebuild; billing/branding seams (spec C5)

- **Decision**: The admin SPA (`apps/admin`) **already contains** every composed
  section (members, invitations, delegations, meetings, recordings, files,
  templates, consent, attendance, sessions, audit explorer + timeline + evidence
  pack). 014 **aggregates** them under a console hub: an enriched **dashboard**
  (org-scoped activity feed + counts + health score + checklist summary) and the
  existing top-nav, plus **new owned sections** (org meeting defaults, retention
  policies, legal holds, support diagnostics, health/checklist detail). It adds
  **billing** and **branding** sections as **seam stubs** — present in nav +
  routed to a "available when feature 015/017 lands" placeholder page — so the
  console structure is complete without a reshape. No composed section is
  rebuilt; the dashboard's activity feed composes the **009 audit explorer** read
  endpoint (org-scoped, redaction-aware) and the existing per-feature list hooks.
- **Rationale**: spec C5 + the standing decision say "compose/surface, do not
  rebuild," and the admin app's `pages/` tree confirms the composed sections
  exist. The dashboard is "a composed read view over existing signals," so it
  reuses the audit explorer + per-section hooks rather than a new aggregation
  engine (FR-020). Seam stubs follow the established present-and-populated-later
  pattern (the retention ports' own precedent).
- **Alternatives considered**:
  - *A new aggregation endpoint that joins all features*: partially adopted — a
    thin **`GET /orgs/:orgId/admin/dashboard`** read endpoint returns the
    server-computed counts + health + checklist summary + a bounded recent-activity
    slice (composed from the audit store), because computing counts client-side
    across many endpoints is chatty and the health/checklist must be server-side
    anyway. It composes existing data; it does not create a parallel store.
  - *Rebuild sections under a new `/console` route tree*: rejected — duplicative;
    the existing routes are the sections.

### R6 — Org vs platform scope; Auditor read-only everywhere (spec C7)

- **Decision**: This is the **organization** admin console. Every endpoint is
  `@OrgScoped()` + `@RequirePermission(...)`, reading through
  `TenantPrismaService` (the data-access-layer tenant boundary). Configuration
  (org defaults, retention, legal holds) requires the **mutating** permissions
  (`org:settings:update`, `retention:manage`, `legalhold:manage`); reads require
  the read permissions (`org:settings:read`, `retention:read`, `diagnostics:read`,
  `audit:read`). The **Auditor** holds only the read permissions and is structurally
  unable to write (no write route admits a role lacking the mutating permission;
  the new mutating permissions are added to `MUTATING_PERMISSIONS` and **not**
  granted to AUDITOR). No platform-operator/super-admin surface exists.
- **Rationale**: Articles VI/VII + spec C7. The scaffold's
  `@OrgScoped`/`TenantPrismaService`/`PermissionsGuard` already enforce tenant
  isolation + default-deny by construction; 014 reuses them verbatim. Adding the
  new mutating permissions to `MUTATING_PERMISSIONS` makes the Auditor-read-only
  matrix test (in `packages/shared`) automatically cover them.
- **Alternatives considered**: a cross-tenant console — explicitly out of scope
  (spec C7); rejected.

### R7 — Every config change audited; the audit store is 009's (spec C6)

- **Decision**: Every owned config write (org-default change, retention-value
  change, legal-hold place/lift) emits through the existing **`AuditRecorder`**
  (`AuditPort`) inside the **same transaction** as the state change, with
  `oldValue`/`newValue` (before/after), `targetType`/`targetId`, actor,
  correlation id. A new **admin-events** action group (`admin.org_defaults.updated`,
  `admin.retention.updated`, `admin.legal_hold.placed`, `admin.legal_hold.lifted`)
  is added to `packages/shared/src/audit.ts` and registered in the recorder's
  `KNOWN_ACTIONS` allow-list (the documented requirement — an unregistered action
  throws at runtime). No parallel audit store; a config write that cannot be
  audited is rejected (the recorder participates in the tx, so a failed audit
  rolls back the change).
- **Rationale**: spec C6 + Article XIV + the established pattern features 001–013
  use (typed event constructors → `AuditRecorder` → hash chain). Emitting in-tx
  gives the atomic "audited-or-not-applied" guarantee (the recorder already
  supports a passed `tx`).
- **Alternatives considered**: a 014-local audit log — rejected (one hardened
  store, Article XIV); separate post-commit audit — rejected (a crash between
  commit and audit would leave an unaudited change; in-tx is the 009 pattern).

### R8 — Heatmaps / usage visualization vs analytics (spec C8)

- **Decision**: No trend-analytics engine. The dashboard's activity/counts are a
  current-posture/recent-activity composed view. A **usage heatmap** (named as an
  innovative addition) is **deferred to a V1/V2 derived current-activity surface**
  and recorded as out-of-scope-for-MVP; analytics/trends are feature 018.
- **Rationale**: spec C8 + blueprint phasing (compliance dashboards → V2;
  analytics → 018). Keeps 014 a management surface, not a telemetry product.
- **Alternatives considered**: build a minimal heatmap now — deferred to keep MVP
  focused on the owned core (defaults/retention/holds/diagnostics/dashboard).

---

## B. Technical-unknown decisions (stack + integration)

### R9 — Module wiring: where the owned code lives & how port bindings are repointed

- **Decision**: A new **`AdminModule`** (`apps/api/src/admin/`) owns the new
  controllers/services/DTOs (org defaults, retention, legal holds, diagnostics,
  dashboard, health/checklist) and the **`OrgSettingsRepository`** for the new
  models. The **real retention adapters** live in `apps/api/src/admin/retention/`
  (one class per port) and the **`OrgDefaultsPort`** adapter likewise. Each
  consuming module repoints its port binding to the 014 adapter via the
  established **`useExisting` / cross-module-import** pattern (the precedent: the
  recording module repoints `CONSENT_GATE_PORT` to the consent-owned adapter, and
  `MEETING_TEMPLATE_PORT` is repointed to the templates resolver). To avoid
  circular imports, the retention adapters depend only on the **raw
  `PrismaClient`** (read the `RetentionPolicy`/`LegalHold` rows) + `API_ENV` (the
  fallback) — exactly as the existing default adapters do — so the consuming
  module imports a small **`AdminRetentionModule`** that exports the adapter
  providers without pulling in the whole `AdminModule`. The `OrgDefaultsPort`
  adapter is exported from a small `AdminDefaultsModule` imported by
  `TemplatesModule` (acyclic: templates currently imports only Auth/Rbac/Audit).
- **Rationale**: mirrors the exact repointing pattern already in the codebase
  (recording/templates/consent); keeping adapters dependency-light (Prisma + env)
  avoids the cycles the existing modules avoid. Splitting the adapter providers
  into thin sub-modules lets a consumer import only what it needs.
- **Alternatives considered**:
  - *Put adapters in each consuming module*: rejected — 014 owns the value, so
    the adapter belongs to 014; the consumer only repoints the binding.
  - *One mega `AdminModule` imported everywhere*: rejected — risks cycles (Admin
    composes recording/files/etc.); thin exporter sub-modules are cleaner.

### R10 — DTO validation, OpenAPI, generated client (Articles XI/XVII/XIX)

- **Decision**: All new endpoints use `class-validator` DTOs with explicit
  `@ApiProperty({ type: ... })` (the `tsx`/esbuild no-decorator-metadata gotcha),
  under the global `ValidationPipe` (whitelist + forbidNonWhitelisted). Retention
  values validated with `@IsInt()`/`@Min()`/`@Max()` against per-class bounds;
  enum DTOs for `dataClass`/`mode`/`scopeType`. The contract is emitted to
  `apps/api/openapi.json` and the client regenerated into `packages/api-client`
  (`pnpm --filter @repo/api-client generate`); `apps/admin` consumes
  `@repo/api-client` only (no hand-written types). Settings forms use RHF + Zod
  (shared schema shape) and surface typed 400/403/409.
- **Rationale**: the repo conventions + Articles XI/XVII/XIX; matches every
  existing module.
- **Alternatives**: Zod-only DTOs at the HTTP boundary — rejected for request
  DTOs (Nest uses class-validator + ValidationPipe repo-wide); Zod is for
  external payloads and the frontend forms.

### R11 — Frontend: hooks, MSW, i18n, a11y

- **Decision**: New TanStack Query hooks (`use-org-defaults`, `use-retention`,
  `use-legal-holds`, `use-diagnostics`, `use-dashboard`/`use-compliance`) over
  `@repo/api-client`, mirroring the existing `use-lobby-policy`/`use-recordings`
  hooks. New pages under `apps/admin/src/pages/` (`settings/meeting-defaults`,
  `settings/retention`, `settings/legal-holds`, `diagnostics`, and the enriched
  `dashboard`), with billing/branding seam-stub pages. MSW handlers per new
  section (generated/aligned to the OpenAPI contract) so the console builds ahead
  of endpoints (Article XX). All strings via `react-i18next` (en + hi added to
  `src/locales/`); status conveyed with text + icon, not color alone; forms
  labeled + keyboard-navigable (WCAG 2.2 AA, FR-032).
- **Rationale**: matches the existing admin app structure and Articles XIX/XX +
  cross-cutting a11y/i18n.
- **Alternatives**: a bespoke fetch layer — prohibited (Article XIX).

### R12 — Migration strategy (additive only)

- **Decision**: One additive Prisma migration adds the new models
  (`OrgMeetingDefaults`, `RetentionPolicy`, `LegalHold`) + their enums
  (`RetentionDataClass`, `RetentionMode`, `LegalHoldScopeType`,
  `LegalHoldStatus`) + the `Organization` back-relations. **No existing model is
  altered** (the `legalHold` columns on chat/recording/file already exist; no
  column is added to other features' tables for MVP). Per-class retention bounds
  are added to `apps/api/src/config/env.ts` (e.g. `CHAT_RETENTION_MIN/MAX_DAYS`)
  with safe defaults; `AUDIT_RETENTION_DEFAULT` stays the one-value `retain` enum
  (014 widens at the row level, not env). No `migrations-extra` SQL needed (these
  models have no append-only/trigger constraint — the audit store that records
  their changes is already append-only).
- **Rationale**: Article XVI (versioned migrations) + the orchestrator's
  additive-only rule; the existing `legalHold` columns mean MVP needs no
  cross-feature schema change.
- **Alternatives**: add `legalHold` to `AttendanceRecord` now — deferred (R4b);
  unnecessary because attendance is never-due by default.

---

## C. Deferred dependencies (carried into plan.md)

- **Billing-settings section** (feature **015**) — seamed now (nav + placeholder),
  populated when 015 lands. No billing logic here.
- **Branding-settings section** (feature **017**) — seamed now, populated when 017
  lands.
- **Audit-log retention deletion automation** — the sweep that would enforce an
  audit-log `{ until }` horizon is a **later slice**; 014 administers the value
  (default `RETAIN`) now, so nothing auto-deletes the audit trail.
- **Usage heatmap / trend analytics** — feature **018** (spec C8); a derived
  current-activity heatmap is a V1/V2 surface, not built tonight.
- **Async heavy-export jobs** — the dashboard/diagnostics compose synchronously
  with bounded paging; BullMQ escalation deferred (matches 009's stance).

## D. Owned-seam obligations FILLED now (with proof)

- **The five retention ports** (006/008/010/013/009) — replaced with org-backed
  adapters; a test per data class proves the owning feature's deletion-due
  computation reflects the org value through the **unchanged** port (SC-004).
- **Legal-hold administration** — place/lift flips the existing per-row
  `legalHold` columns (chat/recording/file) and is honored by attendance's
  never-due default; a test proves a sweep skips held data past retention and
  deletes after a lift (SC-006).
- **Org-default precedence bottom layer** — `OrgDefaultsPort` feeds 011's
  resolver; a test proves a new meeting with no template/override inherits the org
  default, a template overrides it, and a per-meeting value overrides both
  (SC-001).
