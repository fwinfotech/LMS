# Tasks: Admin Console — Org Settings, Retention & Diagnostics

**Input**: Design documents from `specs/014-admin-console/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `014-admin-console`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and this feature carries **four P1 critical paths** (plan Constitution Check XV; SC-001…SC-015
each map to a test). The template's "tests optional" rule is overridden. The highest-coverage critical paths carry
**negatives**: **(a)** the **org-default precedence + inheritance** (a new meeting with no template / no override
**inherits** the org defaults; a template default **overrides** the org default; a per-meeting value **overrides
both** — `per-meeting > template > org default`; a later defaults change is **NOT retroactive** to already-created
meetings; a less-safe default is **allowed but audited**, SC-001/SC-002/SC-003/FR-002…FR-006); **(b)** the
**per-data-class retention VALUE flowing through the five FROZEN seams** (setting `RECORDING = 30d` makes a finalized
recording's `retentionDueAt = meetingEndedAt + 30d` through the **unchanged** `RECORDING_RETENTION_POLICY_PORT`; the
same per class for chat/file/attendance; the audit log administrable at a `RETAIN` default; an out-of-bounds value is
**rejected** `400 RETENTION_OUT_OF_BOUNDS` and nothing saved; an **interface-unchanged** assertion per port,
SC-004/SC-005/FR-007…FR-011); **(c)** the **legal-hold STATE honored by the existing sweeps** (placing a hold flips
the per-row `legalHold` column → the next sweep **skips** the held data even past retention; **lifting** unflips it →
the data is **deleted** on the next sweep; place/lift **audited**; hold **wins while active**, SC-006/FR-012…FR-015);
and **(d)** **support-diagnostics field-level redaction** (a support viewer sees operational health + session-timeline
**metadata** but **never** message bodies / file contents / recording media; a **crafted request** for a redacted
field still omits it; an ambiguous field **defaults to hidden**; diagnostics are **read-only** with **no** write
route; a foreign org → 404 — reusing the **009 SUPPORT redaction profile**, SC-007/FR-016…FR-019). Plus the
**dashboard** is a **read-only** org-scoped composition (counts + recent activity + health band + checklist summary,
SC-008/FR-020), the **health score + compliance checklist** are **server-computed** and **default-deny on "compliant"**
(well-configured → PASS, degraded signal → ATTENTION with explanation, an unavailable/unconfirmed signal → ATTENTION
never a false PASS, a detected **009 chain break** → "audit trail intact" ATTENTION, SC-009/FR-021…FR-024), the
console **composes-not-duplicates** and **seams** billing (015) + branding (017) (SC-010/FR-025…FR-027), **every**
owned config write is **audited with no unaudited path** (SC-011/FR-028), authorization is **default-deny with the
Auditor read-only everywhere** (SC-012/FR-029), **zero cross-organization exposure** across every surface
(SC-013/FR-030), settings are **vertical-aware in presentation** (SC-014/FR-005), and every surface is **WCAG 2.2 AA +
i18n (en+hi)** (SC-015/FR-032). Within each user-story phase the API test tasks come **first** and MUST fail before the
implementation tasks make them pass. The pure tests (the `computeHealthScore()` formula, the redaction-key set, the
retention-bounds predicate) are **unit** tests (no HTTP, no DB); everything else is integration over a booted Nest app
(the 001–013 `apps/api/test/helpers.ts` pattern) against the dev Postgres
(`DATABASE_URL` → `postgresql://videomeet:videomeet@localhost:5434/videomeet`). No live SFU / storage / email is
needed — this feature has no external adapter (diagnostics health is the `ServiceHealthReader` composition of existing
operational signals; the audit chain verification is the existing 009 service). The TEST gate runs package suites **sequentially**
(`pnpm -r --workspace-concurrency=1 test`).

**Organization**: Tasks are grouped by user story (US1–US6 from spec.md, each its own phase) so each story is an
independently implementable, independently testable increment. **US7 (the console COMPOSES, never rebuilds, the
existing per-feature admin surfaces and SEAMS billing 015 + branding 017) has no owned backend endpoint of its own** —
it is a composition/seam *guarantee*, so it is delivered by the frontend seam-stub + nav tasks (T058 billing/branding
stubs, T059 nav surfacing the existing sections) and proven by the cross-cutting composition-and-seams test (T063,
SC-010/FR-025/FR-027) plus the tenant-isolation + authorization matrices (T060/T061) that span every composed surface,
rather than a standalone US7 phase. **This feature is ADDITIVE — a new `apps/api/src/admin/` module +
three additive Prisma models + new `apps/admin` pages.** Per the feature-specific standing decisions it has **two
jobs**: it **OWNS** the genuinely-new capabilities (org meeting defaults, the per-data-class retention VALUE +
legal-hold STATE, support diagnostics, the dashboard + health score + compliance checklist) and it **COMPOSES**
(surfaces, never rebuilds) the per-feature admin surfaces earlier features already built (users/roles 001, meetings
002/003, audit explorer + timeline + evidence pack 009, recordings 008, files 010, templates 011, consent 012,
attendance 013), **seaming** billing (015) + branding (017). It **REUSES — does not duplicate**: the existing
`AuditRecorder` / `AuditEventsRepository` (009, the **frozen** `AuditPort` — emit through it, never a parallel store),
the existing `redactEventForViewer` / `resolveRedactionProfile` SUPPORT profile (009), the existing
`AuditTimelineService` (009, composed by diagnostics), the existing `AuditChainService.verify()` (009, composed by the
"audit trail intact" check — **never** re-verifies), the `@OrgScoped` + `@RequirePermission` + `TenantPrismaService` +
the privileged-MFA-gate pattern (001/RBAC), the `AppException` typed-error envelope + `CursorPaginationQueryDto`, the
five **frozen** retention ports (006/008/010/013/009 — the **binding** is repointed via the proven
`useExisting`/cross-module-import pattern the 008 recording module uses for templates/consent; **no interface, no
sweeper changes**), the existing `apps/admin` MSW + `@repo/api-client` + react-i18next (en+hi) test layer, and the
existing admin sections (members/meetings/audit/recordings/files/templates/consent/attendance) — **aggregated** under
the console hub, not rebuilt.

**This feature FILLS the five retention seams 006/008/010/013/009 left with safe defaults (build-order obligation —
with proof tests).** Per the orchestrator's owned-capability rule it **REPLACES the safe-default binding with the real
org-backed adapter** for each of `RETENTION_POLICY_PORT` (chat), `RECORDING_RETENTION_POLICY_PORT` (recording),
`FILE_RETENTION_POLICY_PORT` (file), `ATTENDANCE_RETENTION_PORT` (attendance), and `AUDIT_RETENTION_PORT` (audit) —
each port's **interface is unchanged** and each owning feature's **idempotent sweep is unchanged** (Article X — the
sweep stays the single deletion authority; shortening a value never deletes in-band). It also **fills the org-default
precedence bottom layer** behind 011's `MeetingTemplateResolver` (the `templateId === null` path + the
template-unset fallback now read the org row via the new `OrgDefaultsPort`, replacing the hard-coded
`PLAIN_ORG_DEFAULTS` constant) — proven by the **precedence** test (T016, US1) and the **per-class seam** tests (T022–T024,
US4) that drive each owning feature's due-time computation through the **unchanged** port and assert it reflects the
org value (SC-001/SC-004/FR-008/FR-017). The legal-hold administration flips the **already-existing** per-row
`legalHold` columns (`ChatMessage`/`Recording`/`File`) the sweepers already exclude — honored by attendance's
never-due default and the audit log's append-only + retain default (SC-006).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US6 — present only on the per-story backend phase tasks (Phases 3–8); Setup / Foundational /
  Frontend / Cross-cutting carry none, except the consolidated frontend tasks which are tagged by the story whose
  surface they implement. **US7 (compose/seam) carries no `[US7]` tag** — it owns no backend endpoint; its guarantee is
  delivered by the frontend seam/nav tasks (T058/T059) and proven by the cross-cutting tests (T060/T061/T063), as noted
  in Organization above
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): **schema/shared → owned API (contract-first) →
  emit OpenAPI + regenerate `@repo/api-client` → seam-fill + proofs → frontend → cross-cutting.** The owned
  read/config endpoints land across the backend phases; the client is regenerated **once** after the last
  contract-changing backend phase (Phase 9, after US6 / before the frontend phase) so the admin surfaces consume a
  stable contract. The five retention-binding swaps + the `OrgDefaultsPort` wiring change **no** HTTP contract (the ports are
  TypeScript interfaces, not routes) — they carry no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's RBAC permissions, audit actions, retention-bounds env vars, and the schema additions
that **every** user story depends on. **No new runtime dependency is introduced** — the audit emit is the existing
009 `AuditRecorder`, the redaction is the existing 009 pure function, the tenant client + guard + MFA gate are the
existing 001/RBAC stack, and the read/config surfaces reuse the existing NestJS + `@nestjs/swagger` + `@repo/api-client`
+ MSW stack from 001–013. No behavior changes here beyond exposing the new (unused-until-wired) permissions/actions.

### Shared RBAC + audit catalog (`packages/shared`)

- [X] T001 [P] Add the new admin permissions to `PERMISSIONS` in `packages/shared/src/rbac.ts` in a clearly-headed "Feature 014 — admin console" block, exactly per [contracts/README.md](./contracts/README.md) "Permissions used / added": **`retention:read`** (read — retention GET + legal-hold list), **`retention:manage`** (mutating + privileged — retention PUT), **`legalhold:manage`** (mutating + privileged — legal-hold place/lift), **`diagnostics:read`** (read — support diagnostics), **`compliance:read`** (read — health score + checklist). Grant in `ROLE_PERMISSIONS`: the three **read** permissions to **OWNER, ADMIN, AUDITOR** (the compliance read roles — mirrors `audit:read`/`recording:read`); the two **mutating** permissions to **OWNER, ADMIN only** (never AUDITOR/HOST/ASSISTANT). Add `retention:manage` + `legalhold:manage` to **both** `MUTATING_PERMISSIONS` **and** `PRIVILEGED_PERMISSIONS` (MFA-gated, like `org:settings:update`); leave the three read permissions **out** of both sets (the Auditor read-only invariant). `org:settings:update` (org-defaults PUT) is **already** mutating+privileged — it is reused, not re-added. Additive only — no existing cell is changed.
- [X] T002 [P] Extend the shared **audit catalog** `packages/shared/src/audit.ts` with a new `ADMIN_ACTIONS` const block (mirroring `AUDIT_SYSTEM_ACTIONS` / `TEMPLATE_ACTIONS`) per data-model.md §7 + the contracts: `admin.org_defaults.updated`, `admin.retention.updated`, `admin.legal_hold.placed`, `admin.legal_hold.lifted` (the four owned config-write actions — facts/ids/before-after only, NEVER a config body's secrets). Export `ADMIN_ACTIONS` + the `AdminAction` union type. This is the **single** place these actions are defined; the recorder allow-list (T004) and the typed event constructors (T013) consume them — they do not re-declare them.
- [X] T003 [P] Surface the new exports from the barrel `packages/shared/src/index.ts` (alongside the already-exported `MUTATING_PERMISSIONS`/`PRIVILEGED_PERMISSIONS`/`PERMISSIONS`/`ROLE_PERMISSIONS` from `./rbac.js` and the `*_ACTIONS` from `./audit.js`): re-export `ADMIN_ACTIONS` + `type AdminAction`; the new `Permission` members ride the existing `PERMISSIONS`/`Permission` re-export (no new symbol needed there). Confirm `pnpm --filter @repo/shared typecheck` stays green.

### Shared matrix test (the Auditor read-only guarantee)

- [X] T004 [P] Register `ADMIN_ACTIONS` in the recorder allow-list `apps/api/src/audit/audit-recorder.service.ts`: add `ADMIN_ACTIONS` to the imports from `@repo/shared` and spread `...ADMIN_ACTIONS` into the `KNOWN_ACTIONS` set (the taxonomy gate — an unknown action throws "Unknown audit action" at emit; the four `admin.*` actions T013 emits must be known so the in-tx audit write passes). Additive — no existing catalog entry is touched.
- [X] T005 [P] Extend the RBAC matrix test `packages/shared/src/rbac.test.ts` (the T013-of-001 matrix encoder, which already asserts AUDITOR holds zero `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only rows): add the five new permissions' expected holders to the **`EXPECTED_MATRIX`** row map (the `Record<Permission, readonly OrgRole[]>` literal — `retention:read`/`diagnostics:read`/`compliance:read` → `['OWNER','ADMIN','AUDITOR']`; `retention:manage`/`legalhold:manage` → `['OWNER','ADMIN']`). **Ordering note:** because `EXPECTED_MATRIX` is typed `Record<Permission, …>`, adding the five members to the `Permission` union in T001 makes `packages/shared` **fail typecheck** until this map is completed — so T005 must land **with/after T001** (same Setup phase, same package; the `[P]` flag still holds against *other* packages' Setup tasks, but T001→T005 within `@repo/shared` is a hard intra-package dependency). The existing "AUDITOR holds none of `MUTATING_PERMISSIONS`" assertion then **automatically** proves the Auditor cannot perform any 014 config write (SC-012); the existing "`PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only rows" assertion proves the two mutating permissions are MFA-gated (they are Owner/Admin-only) while the three read permissions (held by AUDITOR too) stay out of `PRIVILEGED_PERMISSIONS`. This is the canonical place SC-012's matrix guarantee is pinned (the per-route 403 is exercised in the cross-cutting suite, T060).

### API env (per-class retention bounds)

- [X] T006 [P] Add the per-data-class retention **bounds** env vars to `apps/api/src/config/env.ts` `envSchema` + the `ApiEnv` interface + the `loadApiEnv` mapping (the boundary-validation rule, Article XVII; mirrors the existing `*_RETENTION_DEFAULT_DAYS` entries at L129/L145/L221), with safe defaults so dev/test work with none set, exactly as 001–013: `CHAT_RETENTION_MIN_DAYS`/`CHAT_RETENTION_MAX_DAYS`, `RECORDING_RETENTION_MIN_DAYS`/`RECORDING_RETENTION_MAX_DAYS`, `FILE_RETENTION_MIN_DAYS`/`FILE_RETENTION_MAX_DAYS`, `ATTENDANCE_RETENTION_MIN_DAYS`/`ATTENDANCE_RETENTION_MAX_DAYS`, `AUDIT_RETENTION_MIN_DAYS` (e.g. `1`/`3650` per class; attendance min `30`; audit min `365`, no max — `RETAIN` allowed), as `z.coerce.number().int().min(0)` with the documented defaults from [contracts/retention.md](./contracts/retention.md). Add the matching `readonly …RetentionMinDays`/`…RetentionMaxDays` fields + mapping. Document them in `apps/api/.env.example` with the safe defaults. The retention service (T015) reads these bounds; an out-of-bounds value is rejected `400 RETENTION_OUT_OF_BOUNDS` (FR-010).

**Checkpoint**: The shared permissions + audit actions exist and are matrix-pinned (Auditor holds none of the new
mutating ones), the recorder accepts the four `admin.*` actions, and the per-class retention bounds are configured.
**Nothing is wired into a route yet** — Foundational + the user stories build on this base.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive persistence (the three models + four enums + `Organization` back-relations + the single
migration, Article XVI), the `AdminModule` skeleton, and the cross-cutting **owned** building blocks every user story
composes — the `OrgDefaultsPort` seam interface (US1 + the 011-resolver wiring), the diagnostics health source, and
the module wiring scaffold. Per the plan's Structure Decision this blocks **every** user story: no owned
read/config/seam surface can be built until the models, the module, and the shared seam interfaces exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T007 Add the **four new enums** + **three new models** to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 014 — admin console (org settings, retention, legal hold)" sub-block, **exactly** per [data-model.md](./data-model.md) §1–§4 (additive — **no existing model/column is rewritten**; the `legalHold` columns 014 flips already exist on `ChatMessage`/`Recording`/`File`): enums `RetentionDataClass` (`CHAT|RECORDING|FILE|ATTENDANCE|AUDIT_LOG`), `RetentionMode` (`DAYS|RETAIN`), `LegalHoldScopeType` (`SESSION|FILE`), `LegalHoldStatus` (`ACTIVE|LIFTED`); model `OrgMeetingDefaults` (1:1 `organizationId @unique`; `admissionPolicy @default("WAITING_ROOM")`, `recordingDefault @default(false)`, `layoutMode @default("DEFAULT")`, `chatEnabled @default(true)`, `screenSharePolicy @default("HOST_ONLY")`, `reminderOffsetsMinutes Int[] @default([])`, `updatedByAccountId`, timestamps, `@@index([organizationId])`); model `RetentionPolicy` (`organizationId`, `dataClass`, `mode @default(DAYS)`, `retentionDays Int?`, `updatedByAccountId`, timestamps, `@@unique([organizationId, dataClass])`, `@@index([organizationId])`); model `LegalHold` (`organizationId`, `dataClass`, `scopeType`, `scopeId`, `status @default(ACTIVE)`, `reason String?`, `placedByAccountId`, `placedAt`, `liftedByAccountId String?`, `liftedAt DateTime?`, `correlationId`, timestamps, `@@unique([organizationId, dataClass, scopeType, scopeId, status])`, `@@index([organizationId, dataClass, status])`, `@@index([organizationId, scopeType, scopeId])`). All three have an `organization Organization @relation(... onDelete: Cascade)`.
- [X] T008 Add the additive `Organization` back-relations to the `Organization` model in `packages/database/prisma/schema.prisma` (the additive-relation pattern every feature uses) per data-model.md §6: `orgMeetingDefaults OrgMeetingDefaults?`, `retentionPolicies RetentionPolicy[]`, `legalHolds LegalHold[]`. **No other existing model gains a relation** — legal holds reference sessions/files **by id through the tenant client**, not by FK (the denormalized-reference pattern, to avoid coupling 014 to every feature's table) (depends on T007).
- [X] T009 Create and apply the single additive migration: `pnpm --filter @repo/database migrate:dev -- --name admin_console` (filed with a timestamp prefix sorting **after** the 009 `audit_hash_chain` migration so a fresh `prisma migrate deploy` of all migrations in order succeeds). It adds the three tables + four enums + the back-relations; it alters **no** existing model and adds **no** `migrations-extra` SQL (no new append-only/trigger constraint — the audit store that records these changes is already append-only, 009). Regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`). Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order, not just `migrate status` against the dev DB (depends on T007, T008).
- [X] T010 [P] Register the three new models in the tenant boundary `packages/database/src/tenant.ts` `TENANT_OWNED_MODELS` block (so every read/write goes through `TenantPrismaService` and another org is `NOT_FOUND` by construction, Article VII / FR-030): add `OrgMeetingDefaults`, `RetentionPolicy`, `LegalHold` (each is `organizationId`-scoped). Re-export the three model types from `packages/database/src/index.ts` under a "Feature 014 — admin console" block (`type OrgMeetingDefaults`, `type RetentionPolicy`, `type LegalHold` + the four enum types). The legal hold's `scopeId` (a foreign meetingId/fileId) is resolved through the same tenant client, so a foreign scope is unreachable (depends on T007).

### Owned seam interfaces + `AdminModule` skeleton (`apps/api`)

- [X] T011 [P] Create the `OrgDefaultsPort` seam `apps/api/src/admin/org-defaults.port.ts` (NEW — the bottom-of-precedence layer 011's resolver consumes; FR-002/FR-003): the `OrgDefaultsPort` interface (`defaultsFor(organizationId): Promise<ResolvedOrgDefaults>` where `ResolvedOrgDefaults = { admissionPolicy, recordingDefault, layoutMode, chatEnabled, screenSharePolicy, reminderOffsetsMinutes }`) + `ORG_DEFAULTS_PORT` symbol + the default `EnvBackedOrgDefaultsAdapter` that returns the **env-backed safe baseline** (the current `PLAIN_ORG_DEFAULTS` values + env chat/reminder defaults) when **no `OrgMeetingDefaults` row exists** — so behavior is **unchanged** until an Admin saves (the no-row path is identical to today's `PLAIN_ORG_DEFAULTS`). Document that 014's `OrgDefaultsService` (T014) provides the real org-row-backed adapter, and that 011's `MeetingTemplateResolver` repoints to it (T020, US1) **without changing `MeetingTemplatePort`/`ResolvedTemplateConfig`**. This is the seam — the resolver wiring is US1.
- [X] T012 [P] Create the diagnostics operational-health source `apps/api/src/admin/service-health.reader.ts` (NEW — composed by US3; FR-016/FR-018): a small reader that assembles the `{ components: [{ name, status: 'UP'|'DEGRADED'|'DOWN', detail? }], checkedAt }` shape from the existing `ServiceHealth` signals (DB reachability via a cheap `SELECT 1` through the tenant client, the scheduler last-tick if exposed, and the adapter-mocked SFU/storage health flags) — **never** secrets/credentials/tokens/session ids (the baseline scrub, FR-018; status conveyed by text, not color, FR-032). If a richer `ServiceHealth` service already exists in `apps/api/src`, **compose** it here rather than duplicating; otherwise this reader is the minimal composition. Pure of any content (no message bodies/files/media).
- [X] T013 [P] Create the typed admin audit-event constructors `apps/api/src/admin/admin-events.ts` (NEW — mirrors `template-events.ts`/`recording`'s event factories; FR-028): typed builders for the four `ADMIN_ACTIONS` (`adminOrgDefaultsUpdated({ orgId, oldValue, newValue, ... })`, `adminRetentionUpdated({ dataClass, oldValue, newValue, ... })`, `adminLegalHoldPlaced({ holdId, dataClass, scopeType, scopeId, ... })`, `adminLegalHoldLifted({ holdId, ... })`) that produce the `AuditEventInput` the **unchanged** `AuditRecorder.record(event, tx)` consumes — carrying actor / action / `targetType` / `targetId` / `oldValue` / `newValue` (changed fields only) / correlation id, **never** a config body's secrets. They consume `ADMIN_ACTIONS` from `@repo/shared` (T002) — they do not re-declare the action strings (depends on T002).
- [X] T014 [P] Create the `AdminModule` skeleton `apps/api/src/admin/admin.module.ts` (NEW — the owned org-administration module, a 009-sibling) importing `AuthModule`, `RbacModule`, `AuditModule` (for the `AuditRecorder` + the composed `AuditTimelineService`/`AuditChainService`), and the `DatabaseModule`/tenant client; provide `EnvBackedOrgDefaultsAdapter` bound to `ORG_DEFAULTS_PORT` (T011) and the `ServiceHealthReader` (T012); leave the controllers/services empty for now (US1–US6 add them). **Also** create the thin exporter sub-module `apps/api/src/admin/admin-defaults.module.ts` (NEW) that imports `AdminModule` (or directly provides the org-defaults adapter) and **exports** `ORG_DEFAULTS_PORT` so `TemplatesModule` can import it to repoint 011's resolver base (US1, the `useExisting`/cross-module pattern); and the exporter sub-module `apps/api/src/admin/admin-retention.module.ts` (NEW) that will **export** the five retention adapters for the consuming modules to import (US4 fills the adapters). Register `AdminModule` in `apps/api/src/app.module.ts`. The retention sub-module's providers are added in US4; the skeleton exists now so the import graph is acyclic and ready.

**Checkpoint**: The three models are migrated (additive, after 009) and tenant-registered; the `OrgDefaultsPort` +
service-health + admin-event seams exist; the `AdminModule` + the two exporter sub-modules are wired into the app.
**No HTTP contract or behavior has changed yet** — every owned route, the retention adapters, and the resolver
repoint land in the user-story phases. User-story phases can begin.

---

## Phase 3: User Story 1 — An Admin sets org-wide defaults that new meetings inherit (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **org meeting defaults** — the `GET`/`PUT /orgs/:orgId/admin/meeting-defaults` surface
(contract-first, audited, MFA-gated), the `OrgMeetingDefaults` upsert service + `OrgDefaultsPort` real adapter, and
the **wiring into 011's `MeetingTemplateResolver`** so a new meeting **inherits** the org defaults at the **bottom**
of the precedence chain `per-meeting > template > org default` — with a later change **not** retroactive and a
less-safe value **allowed but audited**.

**Independent Test** (spec US1): as an Admin, `PUT` org defaults (waiting room on, recording off, + the other
defaults) → `source: ORG` + an `admin.org_defaults.updated` event; create a meeting with **no template / no override**
→ it inherits the org defaults; from a **template** that differs → the template wins; with a **per-meeting** value →
it wins over both; change a default later → an already-created meeting is **unchanged**; a less-safe default (waiting
room off) is **saved but audited**; an Auditor `PUT` → 403; a foreign org → 404.

**Why first** (plan: "Org-wide defaults are the console's MVP core and the feature's headline acceptance criterion …
this feature **owns** org defaults at the bottom of the precedence chain"): without it an Admin reconfigures safety on
every meeting. **CRITICAL PATH (a).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T015 [P] [US1] Integration test `apps/api/test/us1-org-meeting-defaults.spec.ts` (CRITICAL PATH (a), SC-001/SC-002/SC-011/SC-012/SC-013, FR-001…FR-006/FR-028) — the **HTTP** defaults surface over the booted app: **US1-AS1 (set + audit)**: an Admin `PUT /orgs/:orgId/admin/meeting-defaults { waiting-room on, recording off, … }` → 200 `{ …, source: 'ORG' }`, and an `admin.org_defaults.updated` `AuditEvent` exists with `oldValue`/`newValue` (changed fields), `targetType:'OrgMeetingDefaults'`, actor, correlation id. **GET baseline**: before any save, `GET` → 200 `{ source: 'DEFAULT', updatedByAccountId: null, … }` (the safe env baseline, pre-filled). **US1-AS5 (less-safe allowed but audited)**: a `PUT { admissionPolicy: 'OPEN', recordingDefault: true }` → 200 (allowed) **and** audited (never silent). **US1-AS6 (Auditor denied / cross-tenant)**: an AUDITOR `PUT` → 403 `PERMISSION_DENIED` (recorded `access.denied`); an Owner/Admin **without MFA** `PUT` → 403 `MFA_ENROLLMENT_REQUIRED`; a viewer of org A `PUT`/`GET` `/orgs/<orgB>/admin/meeting-defaults` → 404 `NOT_FOUND`. **Validation**: a bad enum / extra field → 400 `VALIDATION_FAILED` (whitelist). **Idempotency (FR-031)**: two PUTs of the same body → one stored row, last validated write wins, each write individually audited.
- [X] T016 [P] [US1] Integration test `apps/api/test/us1-org-default-precedence.spec.ts` (CRITICAL PATH (a), SC-001/SC-003, FR-002/FR-003/FR-006) — the **precedence + inheritance + non-retroactivity** proof through the **real meeting-creation path** (002/011, the `OrgDefaultsPort` now feeding 011's resolver): **US1-AS2 (inherit)**: with org defaults saved (waiting room on, recording off), create a meeting with `templateId: null` and **no** per-meeting override → the meeting's resolved/snapshotted `admissionPolicy === 'WAITING_ROOM'` and `recordingDefault === false` come from the **org row** (not the hard-coded `PLAIN_ORG_DEFAULTS`); change the org row to a distinct value, create another no-template meeting → it reflects the **new** org value (the resolver reads the live org row for the base). **US1-AS3 (template wins)**: create a meeting from a template whose `admissionPolicy` differs from the org default → the **template** value is resolved (template > org). **US1-AS4 (per-meeting wins)**: create a meeting with an explicit per-meeting `admissionPolicy` over a template + org default → the **per-meeting** value is resolved (per-meeting > template > org). **US1 Edge / SC-003 (non-retroactive)**: snapshot a meeting's resolved config, then change the org defaults → the **already-created** meeting's resolved config is **unchanged** (the default is the baseline at creation, not a live override). Assert the `MeetingTemplatePort`/`ResolvedTemplateConfig` interface is **unchanged** (the resolver gained an injected base, not a new signature).

### Backend implementation for User Story 1

- [X] T017 [P] [US1] Add the org-defaults DTOs to `apps/api/src/admin/dto/org-defaults.dto.ts` (NEW): `OrgMeetingDefaultsDto` (the GET/PUT response: `admissionPolicy`, `recordingDefault`, `layoutMode`, `chatEnabled`, `screenSharePolicy`, `reminderOffsetsMinutes`, `source: 'DEFAULT'|'ORG'`, `updatedByAccountId: string|null`, `updatedAt: string|null`) and `UpdateOrgMeetingDefaultsDto` (the PUT body, all fields required: `admissionPolicy @IsIn(['WAITING_ROOM','OPEN'])`, `recordingDefault @IsBoolean()`, `layoutMode @IsIn([known modes])`, `chatEnabled @IsBoolean()`, `screenSharePolicy @IsIn(['HOST_ONLY','EVERYONE'])`, `reminderOffsetsMinutes @IsArray() @IsInt({each:true}) @Min(0,{each:true})` bounded count) — with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata) so the OpenAPI 3.1 schema + `@repo/api-client` type is correct; the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects unknown fields. Shape per [contracts/org-defaults.md](./contracts/org-defaults.md).
- [X] T018 [US1] Create `apps/api/src/admin/org-defaults.service.ts` (NEW): `get(orgId)` reads the `OrgMeetingDefaults` row through `TenantPrismaService`, returning the **env baseline** (`source: 'DEFAULT'`) when absent or the saved row (`source: 'ORG'`); `update(orgId, dto, actor, tx)` upserts the row (create-on-first-save; last validated write wins, FR-031), computes the changed-field `oldValue`/`newValue`, and **emits `admin.org_defaults.updated` through the `AuditRecorder` in the SAME transaction** (T013's constructor; no unaudited path — a failed audit rolls back the upsert, FR-028). Also implement the **real** `OrgDefaultsPort` adapter here (or a thin `OrgRowOrgDefaultsAdapter` provider in the module) that `defaultsFor(orgId)` returns the saved row mapped to `ResolvedOrgDefaults`, falling back to the env baseline when absent — replacing T011's env-only adapter binding in `AdminModule`/`admin-defaults.module.ts` (depends on T011, T013).
- [X] T019 [US1] Create `apps/api/src/admin/org-defaults.controller.ts` (NEW) per contracts/org-defaults.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin/meeting-defaults')`, `@OrgScoped()`; `GET` → `@RequirePermission('org:settings:read')` → `OrgMeetingDefaultsDto`; `PUT` → `@RequirePermission('org:settings:update')` (mutating + privileged → the guard's MFA gate applies) → upsert via the service in a tenant transaction → the saved `OrgMeetingDefaultsDto` (`source: 'ORG'`). A foreign org is `NOT_FOUND` by the tenant scope; a non-Owner/Admin is 403 (recorded). Register the controller + the `OrgDefaultsService` in `AdminModule` (T014) (depends on T017, T018).
- [X] T020 [US1] Repoint 011's `MeetingTemplateResolver` base to the `OrgDefaultsPort` (the build-order obligation — fill the org-default precedence bottom layer; the `MeetingTemplatePort` interface is **unchanged**): in `apps/api/src/templates/templates.module.ts` import `AdminDefaultsModule` (T014's exporter) and inject `ORG_DEFAULTS_PORT` into `apps/api/src/templates/meeting-template.resolver.ts`; replace the **hard-coded `PLAIN_ORG_DEFAULTS` constant** in the `templateId === null` branch (resolver L46-48) with `await orgDefaults.defaultsFor(organizationId)` mapped to `ResolvedTemplateConfig`, and use the same org-resolved values as the **fallback** for any field a template leaves unset — so a no-template meeting inherits the **org row** (or the identical env baseline when no row exists, preserving today's behavior). Keep `PLAIN_ORG_DEFAULTS`/`NoTemplateAdapter` as the documented env-baseline fallback. The resolved config is still snapshotted onto the meeting at creation (non-retroactivity, FR-006). Verify `TemplatesModule`→`AdminDefaultsModule` is acyclic (AdminDefaults imports only the org-defaults adapter, not Templates) (depends on T011, T018).

**Checkpoint**: US1 — an Admin sets org defaults over a contract-first, audited, MFA-gated surface; a new meeting
**inherits** them at the bottom of `per-meeting > template > org default`; a template/per-meeting value overrides
correctly; a later change is **not** retroactive; a less-safe value is **allowed but audited**; the Auditor is denied
and cross-tenant is 404. **The MVP org-defaults core + the filled precedence seam.** (The admin defaults page lands in
the frontend phase.)

---

## Phase 4: User Story 4 — An Admin configures per-data-class retention and the features' sweeps honor it (Priority: P1) 🎯 MVP

> Sequenced **before** US2/US3 (dashboard/diagnostics) and US5 (legal hold) per the plan's Phase-2 shape ("Owned API
> → **Fill the seams**") and the build-order obligation: the retention **value** seam is the highest-risk owned
> capability (it must flow through five **frozen** ports without an interface change) and US5's legal hold + US6's
> compliance checklist both build on the retention model.

**Goal**: Deliver the owned **per-data-class retention VALUE** — `GET /orgs/:orgId/admin/retention` +
`PUT /orgs/:orgId/admin/retention/:dataClass` (contract-first, bounds-validated, audited, MFA-gated), the
`RetentionPolicy` upsert service, and the **five real org-backed adapters** that **REPLACE** the safe-default
bindings of the frozen ports so each owning feature's deletion-due computation reflects the org value through its
**unchanged** port (chat/recording/file/attendance) with the audit log administrable at a `RETAIN` default.

**Independent Test** (spec US4): as an Admin, set a retention value per class and confirm each owning feature's
retention decision uses the **configured value** through its **existing seam** (e.g. a finalized recording's
`retentionDueAt = meetingEndedAt + 30d`); confirm the seam **interface is unchanged**; confirm the audit-log value is
administrable at a `RETAIN` default; confirm defaults are the **shortest defensible** per class; confirm an
out-of-bounds value is **rejected** (nothing saved); confirm a change is **audited** and **org-scoped**.

**Why** (plan: "the build-order obligation made concrete … this feature **owns** the per-data-class retention
**value** + **fills the seams** 006/008/010/013/009 left … providing the real org-configurable value their
enforcement sweepers consume (interfaces unchanged)"). **CRITICAL PATH (b) — the five frozen-seam proofs + bounds
negative.**

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T021 [P] [US4] Integration test `apps/api/test/us4-retention-config.spec.ts` (CRITICAL PATH (b), SC-004/SC-005/SC-011/SC-012/SC-013, FR-007…FR-011/FR-028) — the **HTTP** retention surface: **US4-AS1 (defaults)**: before any save, `GET /orgs/:orgId/admin/retention` → all **five** classes with their **safe default** (`source: 'DEFAULT'`; shortest defensible per class; `AUDIT_LOG: { mode: 'RETAIN' }`; `ATTENDANCE: retentionDays: null` never-due) + the `minDays`/`maxDays` bounds. **US4-AS2/AS5 (set + audit)**: `PUT /orgs/:orgId/admin/retention/RECORDING { mode:'DAYS', retentionDays:30 }` → 200 `{ source:'ORG' }` + an `admin.retention.updated` event (`oldValue`/`newValue` = `{ dataClass, mode, retentionDays }`, `targetType:'RetentionPolicy'`, `targetId:'RECORDING'`). **US4-AS4 (bounds)**: `PUT … { retentionDays: <below min or above max> }` → 400 `RETENTION_OUT_OF_BOUNDS` and **nothing saved** (a follow-up GET shows the prior valid value / default). **`RETAIN` validity**: `PUT /retention/AUDIT_LOG { mode:'RETAIN' }` → 200; `PUT /retention/CHAT { mode:'RETAIN' }` → rejected if the platform disallows RETAIN for chat (per contract). **US4-AS6 (Auditor / cross-tenant / MFA)**: an AUDITOR `PUT` → 403 (recorded); without MFA → 403 `MFA_ENROLLMENT_REQUIRED`; org A → `/orgs/<orgB>/admin/retention` → 404. Unknown `:dataClass` → 404/400.
- [X] T022 [P] [US4] Integration test `apps/api/test/us4-retention-seam-recording.spec.ts` (CRITICAL PATH (b), SC-004, FR-008/FR-017) — the **recording** seam proof through the **unchanged** `RECORDING_RETENTION_POLICY_PORT`: set `RECORDING = { DAYS, 30 }` via the admin PUT, then drive the existing recording-finalize path (the 008 service) for a meeting that has ended at `T` → assert the recording's computed `retentionDueAt === T + 30d` (the org value flows through the port; the default would have been the env/per-vertical window). Assert the **port interface is unchanged** (the binding swapped from `DefaultRecordingRetentionPolicyAdapter` to the org adapter — same `policyFor({meetingId, meetingEndedAt, vertical})` signature; `recording.service.ts` is untouched). Then invoke `sweepDueRecordings()` directly on a recording past the org-derived due time → it is **deleted** per the configured value (the sweep, 008, enforces it; this feature supplied only the value).
- [X] T023 [P] [US4] Integration test `apps/api/test/us4-retention-seam-chat-file-attendance.spec.ts` (CRITICAL PATH (b), SC-004, FR-008/FR-017) — the remaining frozen-seam proofs (one suite, three classes, all interfaces **unchanged**): **CHAT** — set `CHAT = { DAYS, 14 }`; a chat-bearing meeting ended at `T` → the chat's `retentionDueAt === T + 14d` through `RETENTION_POLICY_PORT.retentionFor({meetingId, meetingEndedAt})`; `sweepDueChat`/the tombstone sweep deletes past due. **FILE** — set `FILE = { DAYS, 90 }`; a file's effective delete-due reflects the org window through `FILE_RETENTION_POLICY_PORT.policyFor(fileId)` (the org adapter supplies `retainUntil = createdAt + 90d`, fed into `computeFileRetentionDueAt`); the files sweep deletes past due. **ATTENDANCE** — set `ATTENDANCE = { DAYS, 365 }`; `ATTENDANCE_RETENTION_PORT.policyFor({organizationId, meetingId})` now returns a non-null `retainUntil` (was always never-due) so attendance becomes due after the org window (the default stays never-due when unset). Each asserts the **same port signature** (binding swapped, owning service untouched) and that the **owning feature's sweep** is the deletion authority (this feature supplied only the value).
- [X] T024 [P] [US4] Integration test `apps/api/test/us4-retention-seam-audit.spec.ts` (SC-004, FR-009/FR-015) — the **audit-log** value seam through the **unchanged** `AUDIT_RETENTION_PORT.policyForAuditLog(orgId)`: with no row, the org adapter returns `{ retain: true, legalHold: false }` (the `RETAIN` default, identical to today); set `AUDIT_LOG = { DAYS, 730 }` via the admin PUT → the adapter now returns `{ retain: { until: <computed> }, legalHold }` reflecting the org value (the **value** is administered now; the audit-deletion **automation is a deferred slice** — no sweep deletes the trail tonight, FR-011/Deferred). Assert the port interface is **unchanged** and the audit module's binding swapped from `RetainAuditRetentionAdapter` to the org adapter.

### Backend implementation for User Story 4

- [X] T025 [P] [US4] Add the retention DTOs to `apps/api/src/admin/dto/retention.dto.ts` (NEW): `RetentionItemDto` (`dataClass: RetentionDataClass`, `mode: 'DAYS'|'RETAIN'`, `retentionDays: number|null`, `source: 'DEFAULT'|'ORG'`, `minDays: number`, `maxDays: number|null`), `RetentionListDto` (`{ items: RetentionItemDto[] }`), and `UpdateRetentionDto` (the PUT body: `mode @IsIn(['DAYS','RETAIN'])`, `retentionDays?` `@ValidateIf(mode==='DAYS') @IsInt() @Min(0)` / forbidden when `RETAIN`) — explicit `@ApiProperty({ type, enum })` on every property; the `:dataClass` path param validated `@IsIn([the five enum values])`. Shape per [contracts/retention.md](./contracts/retention.md).
- [X] T026 [US4] Create `apps/api/src/admin/retention.service.ts` (NEW): `list(orgId)` returns all five classes (saved row → `ORG`, else the env safe default → `DEFAULT`) + the per-class bounds from env (T006); `update(orgId, dataClass, dto, actor, tx)` **validates `retentionDays` against the class bounds** (out of bounds → throw `AppException(400, 'RETENTION_OUT_OF_BOUNDS', …)` — nothing saved, FR-010), rejects `RETAIN` for classes the platform disallows it for, upserts the `(org, dataClass)` row (last validated write wins, FR-031), computes the changed `oldValue`/`newValue`, and **emits `admin.retention.updated` through the `AuditRecorder` in the SAME transaction** (no unaudited path, FR-028). Expose a pure `boundsFor(dataClass)` + the default-value resolution so the adapters (T028) and the GET share one source of truth (depends on T006, T013).
- [X] T027 [US4] Create `apps/api/src/admin/retention.controller.ts` (NEW) per contracts/retention.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin/retention')`, `@OrgScoped()`; `GET` → `@RequirePermission('retention:read')` → `RetentionListDto`; `PUT :dataClass` → `@RequirePermission('retention:manage')` (mutating + privileged → MFA gate) → the saved `RetentionItemDto`. Foreign org / unknown dataClass → `NOT_FOUND`/400; non-Owner/Admin → 403 (recorded). Register the controller + `RetentionService` in `AdminModule` (depends on T025, T026).
- [X] T028 [P] [US4] Create the **five real org-backed retention adapters** in `apps/api/src/admin/retention/` (NEW — each implements its frozen port's exact interface, resolving the `RetentionPolicy` row via the tenant client and computing the **same** `{ retainUntil, legalHold }` / `{ retain, legalHold }` the default adapter returned, but using the org days; the **default-when-absent** path returns the identical safe default so behavior is unchanged until configured): `chat-retention.adapter.ts` (`RetentionPolicyPort.retentionFor({meetingId, meetingEndedAt})` → `retainUntil = meetingEndedAt + orgDays`), `recording-retention.adapter.ts` (`RecordingRetentionPolicyPort.policyFor({meetingId, meetingEndedAt, vertical})`), `file-retention.adapter.ts` (`FileRetentionPolicyPort.policyFor(fileId)` → `retainUntil = file.createdAt + orgDays`, read via tenant client), `attendance-retention.adapter.ts` (`AttendanceRetentionPort.policyFor({organizationId, meetingId})`), `audit-retention.adapter.ts` (`AuditRetentionPort.policyForAuditLog(orgId)` → `RETAIN` or `{ until }`). Each `legalHold` value is the per-row column (chat/recording/file) or the never-due/append-only default (attendance/audit) — US5 sets it. **No interface/method-signature change** to any port (the proof tests T022–T024 assert this) (depends on T010, T026).
- [X] T029 [US4] Repoint the **five consuming modules' retention-port bindings** to the org adapters via the proven `useExisting`/cross-module-import pattern (the 008 recording-module precedent that imports `TemplatesModule`/`ConsentModule` and rebinds with `useExisting`) — **the interfaces + each owning service + each sweeper are UNCHANGED**: provide the five adapters from `admin-retention.module.ts` (T014) and **export** them; then in `apps/api/src/chat/chat.module.ts` rebind `RETENTION_POLICY_PORT → useExisting: ChatRetentionAdapter` (import `AdminRetentionModule`); `apps/api/src/recording/recording.module.ts` rebind `RECORDING_RETENTION_POLICY_PORT → useExisting: RecordingRetentionAdapter`; `apps/api/src/files/files.module.ts` rebind `FILE_RETENTION_POLICY_PORT → useExisting: FileRetentionAdapter`; `apps/api/src/attendance/attendance.module.ts` rebind `ATTENDANCE_RETENTION_PORT → useExisting: AttendanceRetentionAdapter`; `apps/api/src/audit/audit.module.ts` rebind `AUDIT_RETENTION_PORT → useExisting: AuditRetentionAdapter`. Keep each `Default*Adapter`/`NoPremature*Adapter` provided as the documented no-row fallback the org adapter delegates to. Verify the import graph is **acyclic** (`AdminRetentionModule` imports only the tenant client + `AdminModule`'s retention service, never the consuming modules) and that `pnpm --filter @repo/api build` stays green (depends on T028).

**Checkpoint**: US4 — an Admin configures retention per data class over a bounds-validated, audited, MFA-gated surface;
each owning feature's deletion-due computation reflects the **org value** through its **unchanged** port (proven for
chat/recording/file/attendance); the audit log is administrable at a `RETAIN` default; out-of-bounds is rejected;
defaults are the shortest defensible per class; the Auditor is denied and cross-tenant is 404. **The owned retention
value seam is filled and proven real across all five ports.**

---

## Phase 5: User Story 5 — An Admin places and lifts a legal hold that suppresses deletion (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **legal-hold STATE + administration** — `GET`/`POST /orgs/:orgId/admin/legal-holds` +
`POST /orgs/:orgId/admin/legal-holds/:id/lift` (contract-first, audited, MFA-gated, idempotent place / 409-on-double-lift)
— that **flips the existing per-row `legalHold` columns** the data-class sweeps already exclude, so a held item is
**not deleted** even past retention until the hold is **lifted**, with the hold **winning over retention while
active**.

**Independent Test** (spec US5): as an Admin, place a hold on data whose retention has elapsed → the per-data-class
sweep **does not delete** it (hold wins); lift the hold → the data is **deleted** on the next sweep; the held data's
`legalHold` state is what the existing seam exposes (interface unchanged); place/lift are **audited**; holds are
**org-scoped**.

**Why** (plan/standing decision: "this feature provides the **legal-hold STATE per data class** that 006/008/010/013's
sweepers consume … the legal counterpart to retention — a regulated customer's single most important data-preservation
control"). **CRITICAL PATH (c) — the hold-overrides-retention precedence + the column-flip honored by the unchanged
sweep.**

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T030 [P] [US5] Integration test `apps/api/test/us5-legal-hold-precedence.spec.ts` (CRITICAL PATH (c), SC-006/SC-011, FR-012…FR-014/FR-028) — the **place→skip, lift→delete** precedence through the **unchanged** sweeps: **US5-AS1/AS2 (place wins)**: finalize a recording whose retention has **elapsed** (due in the past, via US4's org value); `POST /orgs/:orgId/admin/legal-holds { dataClass:'RECORDING', scopeType:'SESSION', scopeId:<mediaSessionId> }` → 201 `status:'ACTIVE'`, the in-scope `Recording.legalHold` flips `true` **in the same tx**, and an `admin.legal_hold.placed` event exists; run `sweepDueRecordings()` → the recording is **NOT deleted** (the hold wins; the existing sweep already excludes `legalHold=true`). **US5-AS3 (lift → delete)**: `POST /orgs/:orgId/admin/legal-holds/:id/lift` → 200 `status:'LIFTED'`, `Recording.legalHold` flips back `false` (no other ACTIVE hold covers it), an `admin.legal_hold.lifted` event exists; re-run the sweep → the recording **IS deleted** (retention resumed). **US5-AS4 (precedence)**: while ACTIVE the held data is never deleted even past retention. **Idempotent place / 409 double-lift (FR-014, Article XII)**: re-`POST` an already-ACTIVE hold for the same `(dataClass, scopeType, scopeId)` → the existing row (no duplicate, `@@unique status=ACTIVE`); lifting an already-`LIFTED` hold → 409 `LEGAL_HOLD_CONFLICT`. **US5-AS5 (Auditor / cross-tenant / MFA)**: AUDITOR place/lift → 403 (recorded); without MFA → 403 `MFA_ENROLLMENT_REQUIRED`; a `scopeId` belonging to org B (or org B's URL) → 404. **List**: `GET /legal-holds?status=ACTIVE` → only this org's holds (SC-013).
- [X] T031 [P] [US5] Integration test `apps/api/test/us5-legal-hold-multiclass.spec.ts` (SC-006, FR-013/FR-015) — the hold honored across the other classes (the column-flip + the never-due/append-only defaults): **CHAT/FILE** — placing a `SESSION`/`FILE` hold flips the in-scope `ChatMessage.legalHold` / `File.legalHold` columns `true`; the chat/files sweeps skip them past retention; lifting unflips (only if no other ACTIVE hold covers the row) and they become deletable. **ATTENDANCE** — a hold on an attendance scope is honored by the never-due default (attendance is evidence — already preserved); the hold row records the preservation. **AUDIT_LOG** — an `AUDIT_LOG`-class hold reinforces the append-only + `RETAIN` default (a hold can never cause audit deletion, FR-015); assert no deletion path exists. **Overlapping holds** — two ACTIVE holds covering the same row → lifting one keeps `legalHold=true` (the other still covers it); lifting both unflips.

### Backend implementation for User Story 5

- [X] T032 [P] [US5] Add the legal-hold DTOs to `apps/api/src/admin/dto/legal-holds.dto.ts` (NEW): `LegalHoldDto` (the list/place/lift item: `id`, `dataClass`, `scopeType`, `scopeId`, `status`, `reason: string|null`, `placedByAccountId`, `placedAt`, `liftedByAccountId: string|null`, `liftedAt: string|null`), `LegalHoldListDto` (`{ items: LegalHoldDto[], nextCursor: string|null }`), `ListLegalHoldsQueryDto` (`dataClass?`, `status?`, `scopeType?`, `scopeId?`, `limit?`, `cursor?` — reuse `CursorPaginationQueryDto`), `PlaceLegalHoldDto` (`dataClass @IsIn(...)`, `scopeType @IsIn(['SESSION','FILE'])`, `scopeId @IsString()`, `reason? @IsString() @MaxLength(...)`), `LiftLegalHoldDto` (`reason? @IsString()`) — explicit `@ApiProperty`/`@ApiPropertyOptional({ type, enum })` on every property. Shape per [contracts/legal-holds.md](./contracts/legal-holds.md).
- [X] T033 [US5] Create `apps/api/src/admin/legal-holds.service.ts` (NEW): `list(orgId, query)` reads holds via the tenant client (newest-first, cursor-paged, filtered); `place(orgId, dto, actor, tx)` — validate the `scopeId` belongs to the acting org **through the tenant client** (foreign/unknown → `AppException(404)`), upsert the `ACTIVE` hold (idempotent on `(org, dataClass, scopeType, scopeId, status=ACTIVE)` — re-place returns the existing row), **flip the in-scope `legalHold` columns** for `CHAT`/`RECORDING`/`FILE` (the rows the sweeper reads — resolve the in-scope rows by `scopeType`/`scopeId` via the tenant client) **in the same tx**, and emit `admin.legal_hold.placed`; `lift(orgId, id, dto, actor, tx)` — load the hold (foreign/unknown → 404; already `LIFTED` → `AppException(409, 'LEGAL_HOLD_CONFLICT', …)`, never coerced), set `status=LIFTED`/`liftedAt`/`liftedByAccountId`, **unflip** the in-scope `legalHold` columns **only if no other ACTIVE hold covers the row**, and emit `admin.legal_hold.lifted` — all in-tx (no unaudited path, FR-028). The column-flip is the only write to the owning features' tables; it touches **only** the existing `legalHold` boolean (depends on T010, T013).
- [X] T034 [US5] Create `apps/api/src/admin/legal-holds.controller.ts` (NEW) per contracts/legal-holds.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin/legal-holds')`, `@OrgScoped()`; `GET` → `@RequirePermission('retention:read')` → `LegalHoldListDto`; `POST` → `@RequirePermission('legalhold:manage')` (mutating + privileged → MFA) → 201 `LegalHoldDto`; `POST :id/lift` → `@RequirePermission('legalhold:manage')` → 200 `LegalHoldDto`. Foreign org/scope → 404; double-lift → 409; non-Owner/Admin → 403 (recorded). Register the controller + `LegalHoldsService` in `AdminModule` (depends on T032, T033).

**Checkpoint**: US5 — an Admin places/lifts legal holds over an audited, MFA-gated, idempotent surface; placing flips
the existing `legalHold` columns so the **unchanged** sweeps skip the held data past retention; lifting unflips so the
data is deleted on the next sweep; the hold **wins while active**; double-lift is 409; holds are org-scoped. **The
owned legal-hold state is filled and honored by every data-class sweep.**

---

## Phase 6: User Story 3 — A support rep diagnoses an issue without seeing private content (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **support diagnostics** — `GET /orgs/:orgId/admin/diagnostics/health` +
`GET /orgs/:orgId/admin/diagnostics/sessions/:sessionRef/timeline` (read-only, org-scoped) — that expose operational
health + the session timeline **with the 009 SUPPORT redaction profile FORCED** so message bodies / file contents /
recording media are **never** returned, the redaction enforced at the **serialization layer** (crafted-request-proof),
**default-deny** on ambiguous fields, with **no** write route in existence.

**Independent Test** (spec US3): as a support viewer, open diagnostics → operational health + the session-timeline
**metadata/sequence** are visible but **bodies/files/media are absent**; a **crafted request** for a content field
still does not return it; an ambiguous field defaults to **hidden**; the surface is **read-only** (no write route); a
support viewer of org A cannot diagnose org B (404); no payload carries secrets/tokens/session ids.

**Why** (plan/standing decision: "Content-redacted support diagnostics is a headline acceptance criterion … reuse the
009 SUPPORT redaction profile … giving support troubleshooting access without over-exposing private content").
**CRITICAL PATH (d) — the redaction negative/bypass/default-deny/read-only + cross-tenant suite.**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T035 [P] [US3] Integration test `apps/api/test/us3-diagnostics.spec.ts` (CRITICAL PATH (d), SC-007/SC-013, FR-016…FR-019/FR-030) — the **HTTP** diagnostics surface: **US3-AS1 (health)**: a `diagnostics:read` holder (Owner/Admin/Auditor) `GET /orgs/:orgId/admin/diagnostics/health` → 200 `{ components: [{ name, status }], checkedAt }`, **no** content, **no** secrets/tokens/session ids (FR-018); status conveyed by text not color (FR-032). **US3-AS2 (redacted timeline)**: drive a session with a `chat.message_sent` (body), a recording start, a file event; `GET /orgs/:orgId/admin/diagnostics/sessions/:sessionRef/timeline` → the **sequence + metadata** (who joined/admitted, recording started — in order) but the `chat.message_sent` item's `newValue` is **emptied** (body gone) and no `fileContent`/`mediaUrl`/`transcript` appears (the SUPPORT profile, **forced** regardless of the caller's role). **US3-AS3 (bypass-proof + default-deny)**: a **crafted request** asking for a content field directly (a query param / a known content key) **still** does not return it (redaction is the 009 pure function at serialization, not a UI filter); an ambiguous/unknown content field defaults to **hidden**. **US3-AS4 (read-only)**: assert there is **no** `POST/PATCH/PUT/DELETE` route under `/admin/diagnostics/**` in the booted app's route table (scan the Nest router) — the surface inspects, never changes. **US3-AS5 (cross-tenant)**: a support viewer of org A → `/orgs/<orgB>/admin/diagnostics/...` → 404; a foreign `:sessionRef` → 404. **403**: a non-`diagnostics:read` role (Host/Participant) → 403 (recorded).

### Backend implementation for User Story 3

- [X] T036 [P] [US3] Add the diagnostics DTOs to `apps/api/src/admin/dto/diagnostics.dto.ts` (NEW): `OperationalHealthDto` (`{ components: ComponentHealthDto[], checkedAt: string }`, `ComponentHealthDto = { name, status: 'UP'|'DEGRADED'|'DOWN', detail?: string }`) and `SessionTimelineDto` reusing the **009** `SessionTimelineResponseDto` shape (`{ sessionRef, items: RedactedTimelineItemDto[], nextCursor }`) + a `DiagnosticsTimelineQueryDto` (`limit?`/`cursor?` — **no** `view` param; the SUPPORT profile is forced server-side) — explicit `@ApiProperty({ type, enum })` per property. Shape per [contracts/diagnostics.md](./contracts/diagnostics.md).
- [X] T037 [US3] Create `apps/api/src/admin/diagnostics.service.ts` (NEW) composing existing 009 building blocks (adds **no** table): `health(orgId)` returns the `ServiceHealthReader` (T012) output (operational health, no content); `timeline(orgId, sessionRef, options)` **delegates to the existing 009 `AuditTimelineService.forSession(sessionRef, options, 'support')`** — passing the **`'support'` redaction profile unconditionally** (the diagnostics surface forces SUPPORT regardless of the caller's role, so a support request only ever redacts MORE) so bodies/files/media are stripped at serialization via the existing `redactEventForViewer` (a foreign session → 404 by the tenant client, FR-030). Do **not** re-implement the timeline or the redaction — reuse them (depends on T012, T036).
- [X] T038 [US3] Create `apps/api/src/admin/diagnostics.controller.ts` (NEW) per contracts/diagnostics.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin/diagnostics')`, `@OrgScoped()`, `@RequirePermission('diagnostics:read')`; `GET health` → `OperationalHealthDto`; `GET sessions/:sessionRef/timeline` → `SessionTimelineDto`. **Only `@Get` handlers** (the read-only structural guarantee — no write route exists, FR-016); foreign org/session → 404; non-permitted role → 403 (recorded). Register the controller + `DiagnosticsService` in `AdminModule` (depends on T036, T037).

**Checkpoint**: US3 — a support viewer sees operational health + the session-timeline metadata but **never** bodies/
files/media (the forced 009 SUPPORT profile, crafted-request-proof, default-deny); the surface is **read-only** (no
write route); cross-tenant is 404; no payload leaks secrets/tokens/session ids. **The content-redacted support
diagnostics path, with negatives.**

---

## Phase 7: User Story 2 — An Owner sees all activity across the organization on one dashboard (Priority: P1) 🎯 MVP

**Goal**: Deliver the owned **dashboard** — `GET /orgs/:orgId/admin/dashboard` — a **read-only**, org-scoped
composition of recent activity (the 009 audit explorer, redaction-aware) + key counts (members/meetings/recordings
via the tenant client) + the health band + the checklist summary, respecting each composed signal's
permission/redaction.

**Independent Test** (spec US2): drive representative activity in one org, open the dashboard → its recent activity +
counts + health score + checklist summary, **scoped to that org**; a viewer from another org sees **none** of it; the
dashboard performs **reads only** (no write by viewing).

**Why** (plan: "The aggregated dashboard is the console's MVP landing surface … the most-visited surface and the entry
point to every other section"). It composes existing signals (not a new engine) but is core to the MVP.

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T039 [P] [US2] Integration test `apps/api/test/us2-dashboard.spec.ts` (SC-008/SC-013, FR-020) — the **HTTP** dashboard: **US2-AS1/AS2 (activity + counts + health + summary)**: drive activity (a member added, a meeting, a recording, an `admin.retention.updated`); an Owner `GET /orgs/:orgId/admin/dashboard` → 200 `{ counts: { members, upcomingMeetings, activeMeetings, recordings, openComplianceItems }, recentActivity: [auditEvent…], health: { score, band }, checklistSummary: { pass, attention } }` — `recentActivity` is a bounded newest slice of the **009 audit explorer** rendered with the **viewer's** redaction (never bodies/media). **US2-AS4 (cross-tenant)**: a viewer of org B sees only org B's activity/counts — never org A's (SC-013). **US2-AS5 (read-only)**: viewing the dashboard performs **no** state change (assert no new rows beyond the read; no audit write by a GET). **403**: a non-`org:settings:read` role → 403. (`health`/`checklistSummary` are computed by the US6 compliance service, consumed here — this test asserts the dashboard surfaces them; the per-check correctness is US6's suite.)

### Backend implementation for User Story 2

- [X] T040 [P] [US2] Add the dashboard DTO to `apps/api/src/admin/dto/dashboard.dto.ts` (NEW): `DashboardDto` (`counts: DashboardCountsDto`, `recentActivity: AuditEventViewDto[]` reusing the 009 redacted event view, `health: HealthSummaryDto = { score: number, band: 'GOOD'|'FAIR'|'AT_RISK' }`, `checklistSummary: { pass: number, attention: number }`) — explicit `@ApiProperty({ type, enum })` per property. Shape per [contracts/dashboard.md](./contracts/dashboard.md).
- [X] T041 [US2] Create `apps/api/src/admin/dashboard.service.ts` (NEW) composing existing reads (adds **no** table): `dashboard(orgId, viewerProfile)` computes `counts` via the tenant client (members, upcoming/active meetings, recordings — bounded queries over existing tables) with `openComplianceItems` = the checklist's `attention` count (from the US6 compliance service, T044); `recentActivity` = a **bounded newest slice** of the **009 audit explorer** (`AuditEventsRepository`/the existing list read), enriched + **redacted for the viewer** via the existing `redactEventForViewer` (FR-020); `health`/`checklistSummary` from the US6 `ComplianceService.compute(orgId)` (T044). **Reads only** — no write occurs (SC-008). Tenant-scoped throughout (depends on T044).
- [X] T042 [US2] Create `apps/api/src/admin/dashboard.controller.ts` (NEW) per contracts/dashboard.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin')`, `@OrgScoped()`; `GET dashboard` → `@RequirePermission('org:settings:read')` → `DashboardDto` (the response respects each composed signal's permission/redaction). Foreign org → 404; non-permitted → 403. Register the controller + `DashboardService` in `AdminModule` (depends on T040, T041).

**Checkpoint**: US2 — an Owner sees the org's recent activity + counts + health band + checklist summary on one
read-only, org-scoped dashboard; cross-tenant is invisible; viewing changes no state. **The MVP landing/composing
hub.** (The enriched dashboard page lands in the frontend phase.)

---

## Phase 8: User Story 6 — An Owner reviews the org health score and compliance-readiness checklist (Priority: P2)

**Goal**: Deliver the owned **health score + compliance-readiness checklist** — `GET /orgs/:orgId/admin/compliance` —
both **computed server-side** from existing signals (settings, 012 consent, 001 MFA, the **009 chain-verification
result**), each check **PASS/ATTENTION** with an explanation + remediation link, **default-deny on "compliant"** (an
unavailable/unconfirmed signal → ATTENTION; a detected 009 chain break → "audit trail intact" ATTENTION).

**Independent Test** (spec US6): configure an org to a known state (retention set per class, consent current, MFA
enforced, audit intact) → the checks **pass** and the score reflects good posture; degrade a signal (unset a retention
class, lapse consent, remove privileged MFA, break the chain) → the relevant check flips to **ATTENTION** with an
explanation and the score drops; both are **server-computed**; both are **org-scoped**.

**Why** (plan: "the flagship innovative additions … turn scattered signals into an actionable posture summary — high
differentiating value for regulated customers — but they **compose** the core signals rather than being the
operational core, so they sit at P2 atop US1–US5").

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T043 [P] [US6] Unit test `apps/api/src/admin/compliance.service.spec.ts` (PURE, no HTTP/DB — the `computeHealthScore()` + the checklist verdict rules, SC-009) — assert `computeHealthScore(signals)` is **deterministic** and **server-side** (a function of the passed signals, never client-supplied), is higher for a well-configured posture and lower for a degraded one, and bands `GOOD|FAIR|AT_RISK` by the documented thresholds; assert each checklist item's verdict rule: `retention.configured` PASS only when all classes are set (or defaulted-safe per the rule), `consent.policy.current` PASS only with a current 012 policy, `mfa.privileged.enforced` PASS only when all Owner/Admin have MFA, `audit.trail.intact` PASS only when the **009 verification result is `intact`** (a break → ATTENTION), `waitingroom.default.safe` PASS only when `admissionPolicy === 'WAITING_ROOM'`, `legalhold.available` PASS once 014 ships; assert **default-deny on "compliant"**: an **unavailable/unknown** signal yields **ATTENTION** (or "not yet configured"), **never** a false PASS (the canonical place SC-009's default-deny rule is pinned).
- [X] T044 [P] [US6] Integration test `apps/api/test/us6-compliance.spec.ts` (SC-009/SC-013, FR-021…FR-024) — the **HTTP** compliance surface composing the **live** signals: **US6-AS1/AS2/AS3 (well-configured)**: an org with retention set per class, a current consent policy (012), privileged MFA enforced (001), and an intact chain (009) → `GET /orgs/:orgId/admin/compliance` → 200 with the corresponding checks `PASS`, the `health.band` `GOOD`, and `contributors`. **US6-AS4 (degraded)**: unset a retention class → `retention.configured` flips `ATTENTION` (explanation + `remediationSection`); remove MFA from a privileged member → `mfa.privileged.enforced` `ATTENTION`; lapse/retire the consent policy → `consent.policy.current` `ATTENTION`; a **detected 009 chain break** (the existing tamper-simulation) → `audit.trail.intact` `ATTENTION` (FR-023) — and the health score drops each time. **US6-AS5 (cross-tenant)**: another org sees only its own posture (SC-013). **US6-AS6 / FR-024 (remediation link)**: each `ATTENTION` item carries a `remediationSection` path to the console section. **403**: a non-`compliance:read` role → 403.

### Backend implementation for User Story 6

- [X] T045 [P] [US6] Add the compliance DTOs to `apps/api/src/admin/dto/compliance.dto.ts` (NEW): `ComplianceDto` (`health: HealthDetailDto = { score, band, contributors: ContributorDto[] }`, `checklist: { items: ChecklistItemDto[], summary: { pass, attention } }`), `ChecklistItemDto = { id, status: 'PASS'|'ATTENTION', explanationKey: string, remediationSection: string }`, `ContributorDto = { key, weight, value }` — explicit `@ApiProperty({ type, enum })` per property. Shape per [contracts/dashboard.md](./contracts/dashboard.md) (the compliance section).
- [X] T046 [US6] Create `apps/api/src/admin/compliance.service.ts` (NEW — pure-of-side-effects computation over existing signals; adds **no** table): a single `compute(orgId): Promise<ComplianceDto>` that gathers the signals via the tenant client + the existing services — `RetentionPolicy` rows (T026), 012 `ConsentPolicy`/`Version` (the consent module's read), 001 `Account.mfaState` × Owner/Admin memberships, the **009 `AuditChainService.verify(orgId)` result** (compose it — **never** re-verify; 009 owns integrity), `OrgMeetingDefaults.admissionPolicy`, and the legal-hold-administration presence — then runs the **pure `computeHealthScore()`** + the **pure checklist verdict** functions (extracted for T043's unit test) applying **default-deny on "compliant"** (an unavailable signal → ATTENTION, FR-023). Returns the per-check `PASS|ATTENTION` + `explanationKey` (i18n) + `remediationSection` path (FR-024). Org-scoped; reads only (depends on T026, T015-of-009's `AuditChainService`).
- [X] T047 [US6] Create `apps/api/src/admin/compliance.controller.ts` (NEW) per contracts/dashboard.md: `@ApiTags('admin')`, `@Controller('orgs/:orgId/admin')`, `@OrgScoped()`, `@RequirePermission('compliance:read')`; `GET compliance` → `ComplianceDto`. Foreign org → 404; non-permitted → 403. Register the controller + `ComplianceService` in `AdminModule`. (The US2 dashboard service T041 now consumes `ComplianceService.compute()` for its `health`/`checklistSummary`/`openComplianceItems` — confirm that wiring.) (depends on T045, T046).

**Checkpoint**: US6 — the health score + compliance checklist are **server-computed** from existing signals, each
check PASS/ATTENTION with an explanation + remediation link, **default-deny on "compliant"** (unknown → ATTENTION, a
009 chain break → audit-trail-intact ATTENTION); both are org-scoped. **The compliance-readiness posture surface.**

---

## Phase 9: API client regeneration (after all contract-changing backend phases)

**Purpose**: All owned HTTP endpoints (US1–US6) now exist; regenerate the typed client **once** so the admin SPA
consumes the final, stable contract (Articles XI/XIX). The five retention-binding swaps (US4 T029) + the
`OrgDefaultsPort` resolver repoint (US1 T020) changed **no** HTTP contract (TypeScript interfaces, not routes) and
carry no client-regen step.

- [X] T048 Emit the OpenAPI document + regenerate the typed client after the last contract-changing backend phase: `pnpm --filter @repo/api openapi:emit` (re-emits `apps/api/openapi.json`) then `pnpm --filter @repo/api-client generate` (regenerates `packages/api-client/src/schema.ts` — generated **and committed**). The new operations surface for `apps/admin`: `GET`/`PUT /orgs/{orgId}/admin/meeting-defaults`, `GET /orgs/{orgId}/admin/retention` + `PUT …/retention/{dataClass}`, `GET`/`POST /orgs/{orgId}/admin/legal-holds` + `POST …/{id}/lift`, `GET /orgs/{orgId}/admin/diagnostics/health` + `…/sessions/{sessionRef}/timeline`, `GET /orgs/{orgId}/admin/dashboard`, `GET /orgs/{orgId}/admin/compliance`. Verify `pnpm -r typecheck` stays green (depends on T019, T027, T034, T038, T042, T047).

**Checkpoint**: The contract is emitted and the client regenerated; every owned operation is typed for the admin SPA.
Frontend work can begin against the real client (and continues to mock via MSW per Article XX).

---

## Phase 10: Frontend — the owned console sections + the enriched dashboard + the seam stubs (`apps/admin`)

**Purpose**: Add the new **owned** admin sections (meeting defaults, retention, legal holds, diagnostics, compliance,
enriched dashboard) and the **seam stubs** (billing 015, branding 017), all over `@repo/api-client` only (Article XIX)
with MSW per section (Article XX), react-i18next (en+hi), and WCAG 2.2 AA — **composing**, not rebuilding, the
existing sections. Each page has a component test; UI strings are i18n keys. Pages are independent files → many are
`[P]`.

### Hooks (TanStack Query over `@repo/api-client`)

- [X] T049 [P] Add the data hooks under `apps/admin/src/hooks/` (mirroring the existing `use-audit.ts`/`use-recordings.ts` pattern — `@repo/api-client` `GET/PUT/POST` via TanStack Query v5, typed, with query keys + invalidation): `use-org-defaults.ts` (`GET`/`PUT meeting-defaults`), `use-retention.ts` (`GET retention`, `PUT retention/:dataClass`), `use-legal-holds.ts` (`GET`/`POST legal-holds`, `POST :id/lift`), `use-diagnostics.ts` (`GET diagnostics/health`, `GET …/sessions/:ref/timeline`), `use-dashboard.ts` (`GET dashboard`), `use-compliance.ts` (`GET compliance`). No hand-written request/response types (the generated client only). [P] — distinct files.

### MSW handlers + i18n strings

- [X] T050 [P] Add MSW handlers per new section to `apps/admin/src/test/msw.ts` (the contract-driven mocks, Article XX) for all nine owned operations (meeting-defaults GET/PUT, retention GET/PUT, legal-holds GET/POST/lift, diagnostics health/timeline, dashboard, compliance) returning the contract's example payloads (including a redacted timeline item, a degraded checklist item, a `source: 'DEFAULT'` vs `'ORG'` defaults payload) so the pages render + test ahead of/independent of the live API.
- [X] T051 [P] Add the admin-console i18n strings to `apps/admin/src/locales/en.ts` **and** `apps/admin/src/locales/hi.ts` (en + hi, Article-cross-cutting; the keys the pages + nav + checklist `explanationKey`s reference): the nav labels (`nav.meetingDefaults`, `nav.retention`, `nav.legalHolds`, `nav.diagnostics`, `nav.compliance`, `nav.billing`, `nav.branding`), the settings/retention/legal-hold/diagnostics/compliance page copy + form labels, the health-band labels (`GOOD|FAIR|AT_RISK` — text, not color), the checklist `compliance.*` explanation keys (matching the server's `explanationKey`s), and the seam-stub "available when 015/017 lands" copy. Keep en + hi in sync (the i18n-parity test T064 asserts no missing key).

### Owned section pages (composing the generated client) + tests

- [X] T052 [P] Create `apps/admin/src/pages/settings/meeting-defaults.tsx` (NEW) — the **vertical-aware** org-defaults form (RHF + Zod over `use-org-defaults`): renders the safe baseline (`source: DEFAULT`) pre-filled, lets an Admin set waiting-room/recording/layout/chat/share/reminders, presents **vertical-appropriate panels/labels/recommended values** for the org's active vertical over the shared model (FR-005/SC-014), shows the `source` (DEFAULT vs ORG), and on save invalidates the query + surfaces the audit note. WCAG 2.2 AA (labeled, keyboard-navigable; status not by color). Component test `apps/admin/src/pages/settings/meeting-defaults.test.tsx` (renders, validates, submits via MSW; asserts vertical-label switching). [P].
- [X] T053 [P] Create `apps/admin/src/pages/settings/retention.tsx` (NEW) — the bounds-validated per-class retention form (RHF + Zod over `use-retention`): renders all five classes with their value + `source` + `min…max` bounds, validates client-side against the bounds before the round-trip, surfaces `RETENTION_OUT_OF_BOUNDS` from the API as a field error, and shows the `RETAIN` option for the audit log. WCAG 2.2 AA. Component test `apps/admin/src/pages/settings/retention.test.tsx` (renders five classes, rejects out-of-bounds, submits a valid value via MSW). [P].
- [X] T054 [P] Create `apps/admin/src/pages/settings/legal-holds.tsx` (NEW) — the place/lift surface (over `use-legal-holds`): lists holds (filterable by status/class), a place form (`dataClass`/`scopeType`/`scopeId`/`reason`), and a lift action with confirm; surfaces the 409-on-double-lift and the 404-on-foreign-scope as clear errors. WCAG 2.2 AA. Component test `apps/admin/src/pages/settings/legal-holds.test.tsx` (lists, places, lifts via MSW; asserts the lifted state). [P].
- [X] T055 [P] Create `apps/admin/src/pages/diagnostics/index.tsx` (NEW) — the read-only diagnostics surface (over `use-diagnostics`): operational health (component statuses with **text + icon**, not color alone) + a session-timeline viewer keyed by `sessionRef` rendering the **redacted** sequence/metadata (bodies/files/media already absent from the API). No write controls (read-only). WCAG 2.2 AA. Component test `apps/admin/src/pages/diagnostics/diagnostics.test.tsx` (renders health + a redacted timeline via MSW; asserts no body/file/media field is shown). [P].
- [X] T056 [P] Create `apps/admin/src/pages/compliance/index.tsx` (NEW) — the health-score + checklist detail (over `use-compliance`): the score + band (text, not color), each check's PASS/ATTENTION state with a **non-color cue** (icon/label) + its i18n explanation + a remediation link (`remediationSection`) routing to the relevant console section (FR-024). WCAG 2.2 AA. Component test `apps/admin/src/pages/compliance/compliance.test.tsx` (renders PASS + ATTENTION items, asserts the non-color cue + the remediation link via MSW). [P].
- [X] T057 [US2] Enrich the existing `apps/admin/src/pages/dashboard.tsx` (composed landing hub) with `use-dashboard`: counts + recent activity (the redacted 009 explorer slice) + the health band + the checklist summary, each linking to its section (the dashboard is the composing hub, US2-AS3). WCAG 2.2 AA; reads only. Extend `apps/admin/src/pages/dashboard.test.tsx` (renders counts/activity/health/summary via MSW; asserts the section links). (Composes the US6 compliance + the US2 dashboard endpoints.)
- [X] T058 [P] Create the **seam stub** pages `apps/admin/src/pages/billing/index.tsx` and `apps/admin/src/pages/branding/index.tsx` (NEW — structurally present, clearly "activates when feature 015/017 lands", no billing/branding logic; FR-027/SC-010): a simple i18n placeholder card per the seam copy (T051). Component tests `apps/admin/src/pages/billing/billing.test.tsx` / `branding/branding.test.tsx` assert the seam placeholder renders (the console is complete + not misleading before 015/017). [P].

### Routing + navigation (composing hub)

- [X] T059 Register the new routes in `apps/admin/src/app.tsx` (the `<Routes>` block, after the existing `/settings/auto-admit`, `/audit/*`, `/recordings`, `/consent/*`, `/attendance/*` routes): `/settings/meeting-defaults` → `MeetingDefaultsPage`, `/settings/retention` → `RetentionPage`, `/settings/legal-holds` → `LegalHoldsPage`, `/diagnostics` → `DiagnosticsPage`, `/compliance` → `CompliancePage`, `/billing` → `BillingPage` (seam), `/branding` → `BrandingPage` (seam). Add the matching `<Link to=...>{t('nav....')}</Link>` entries to `apps/admin/src/components/admin-shell.tsx` (the nav, grouped logically under Settings/Compliance/Diagnostics) so every new section is reachable from the composing hub — **surfacing**, not duplicating, the existing sections (depends on T052–T058).

**Checkpoint**: The admin SPA has the owned sections (meeting defaults, retention, legal holds, diagnostics,
compliance) + the enriched dashboard + the billing/branding seam stubs, all over the generated client with MSW + en/hi
i18n + WCAG 2.2 AA, reachable from the nav. **The console composes the existing sections and adds the owned ones; the
seams are present and ready.**

---

## Phase 11: Cross-cutting tests (the P1 guarantees across every surface)

**Purpose**: The matrix/isolation/audit-completeness/composition guarantees that span **all** console surfaces — the
proofs the spec marks "verified across every surface" (SC-010…SC-015). These run after the surfaces exist (they
exercise the whole console). Each is a negative-bearing suite.

- [X] T060 [P] Integration test `apps/api/test/admin-authorization-matrix.spec.ts` (SC-012, FR-029) — **authorization is default-deny and the Auditor is read-only everywhere**: across **every** owned config-write route (`PUT meeting-defaults`, `PUT retention/:dataClass`, `POST legal-holds`, `POST legal-holds/:id/lift`), assert an **AUDITOR** is `403 PERMISSION_DENIED` (recorded `access.denied`) and an Owner/Admin **without MFA** is `403 MFA_ENROLLMENT_REQUIRED`; assert each **read** route (`GET dashboard`/`retention`/`legal-holds`/`diagnostics/*`/`compliance`) **succeeds** for the Auditor (read-only access is preserved) and is `403` for a role lacking the read permission (Host/Participant where applicable). Complements the `packages/shared` matrix test (T005) with the per-route runtime proof.
- [X] T061 [P] Integration test `apps/api/test/admin-tenant-isolation.spec.ts` (SC-013, FR-030) — **zero cross-organization exposure across every surface**: for a viewer of org A, assert **every** `/orgs/<orgB>/admin/...` route (dashboard, meeting-defaults GET/PUT, retention GET/PUT, legal-holds GET/POST/lift, diagnostics health + timeline, compliance) → `404 NOT_FOUND` (indistinguishable from nonexistent); assert a legal-hold `scopeId` belonging to org B is unreachable from org A (404); assert org A's saved defaults/retention/holds **never** appear in org B's reads. Enforced at the data-access layer (`TenantPrismaService`), spanning **all** owned surfaces.
- [X] T062 [P] Integration test `apps/api/test/admin-audit-completeness.spec.ts` (SC-011, FR-028) — **every config change is audited; no unaudited path**: assert each owned config write (`PUT meeting-defaults`, `PUT retention/:dataClass`, `POST legal-holds`, `POST :id/lift`) writes exactly one corresponding `admin.*` `AuditEvent` (actor / `oldValue`/`newValue` / `targetType`/`targetId` / correlation id / time) to the **009** hash-chained store **in the same transaction**, and that a **forced audit-write failure** (a stubbed recorder error) **rolls back** the config change (a change that cannot be audited is rejected — the atomic-emit invariant); assert there is **no** owned config path that mutates a setting without an audit event (a code-surface assertion that every `AdminModule` mutating service calls `AuditRecorder.record` in its write tx). Confirms the console authors **no parallel audit store** (it emits through the existing `AuditPort`).
- [X] T063 [P] Integration test `apps/api/test/admin-composition-and-seams.spec.ts` (SC-010, FR-025/FR-027) — **composes, never duplicates; billing/branding seamed**: assert the console adds **no** parallel store for the composed capabilities — there is **one** users/roles store (001), **one** audit store (009), **one** recordings store (008), **one** templates/consent/attendance store (011/012/013); the dashboard's `recentActivity` reads the **existing** 009 `AuditEvent` table (not a copy) and the diagnostics timeline composes the **existing** `AuditTimelineService` (a grep-style assertion over `AdminModule` that it instantiates **no** duplicate audit/recording/template model); and assert (frontend, in `apps/admin`) the **billing (015)** and **branding (017)** sections are **present as seams** (the routes/pages exist and render the placeholder) so the console is complete and not misleading before those features land.
- [X] T064 [P] Frontend i18n + a11y parity test `apps/admin/src/locales/admin-console-i18n.test.ts` (SC-015, FR-032) — **accessibility + internationalization across the console surfaces**: assert en + hi have **identical key sets** for all admin-console namespaces added in T051 (no missing/dangling key — the existing `attendance-i18n.test.ts`/`audit-i18n.test.ts` pattern), and that every new page's status/health is conveyed with a **non-color cue** (text/icon — assert the rendered checklist/health/health-component elements expose a label/role, not color alone) and forms are labeled/keyboard-navigable (the WCAG 2.2 AA acceptance check, reusing the existing testing-library a11y assertions).

**Checkpoint**: Cross-cutting — authorization is default-deny with the Auditor read-only on every surface; cross-tenant
is 404 everywhere; every config change is audited with no unaudited path and no parallel store; the console composes
(not duplicates) and seams billing/branding; the surfaces are WCAG 2.2 AA + en/hi. **All P1/P2 guarantees verified
across every console surface.**

---

## Phase 12: Final validation (quality gates)

**Purpose**: Run the full gate set from the repo root (the orchestrator's gate list; quickstart §"Quality gates").
All must be green before the stage reports success.

- [X] T065 Run the quality gates from the repo root (set `$env:DATABASE_URL` first for DB-hitting tests): `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build`, and the TEST gate **sequentially** `pnpm -r --workspace-concurrency=1 test` (the jsdom admin/web suites must not run concurrently with the api/DB suite). Targeted while finishing: `pnpm --filter @repo/api test` (AdminModule + the five retention-adapter seam tests + the legal-hold sweep tests + the cross-cutting matrix/isolation/audit suites), `pnpm --filter @repo/admin test` (the new pages/hooks — re-run in isolation if a UI test flakes under load), `pnpm --filter @repo/shared test` (the RBAC matrix — the Auditor holds none of the new mutating permissions). If `@repo/api` fails **only** with "Worker exited unexpectedly" (no `× test name`), re-run it (up to 3×) — a Windows vitest/tinypool infra crash, not a test failure; if the only failure is DB connectivity, restore `videomeet-pg` (`docker start videomeet-pg`) and retry. Confirm the contract was regenerated (T048) and committed.

**Checkpoint**: All gates green — typecheck, lint, build, and the sequential test suite. **Feature 014 is complete:
the owned org defaults / retention value / legal-hold state / support diagnostics / dashboard / health + compliance
checklist are delivered and audited; the five retention seams are filled and proven; the console composes the existing
sections and seams billing/branding.**

---

## Dependencies & Execution Order

**Phase order (hard gates)**:

1. **Setup (Phase 1)** — shared RBAC/audit/env. No dependency; all `[P]`.
2. **Foundational (Phase 2)** — models + migration + module skeleton + seams. Depends on Setup. **BLOCKS every user
   story.**
3. **User stories (Phases 3–8)** — in the sequenced order **US1 → US4 → US5 → US3 → US2 → US6** (org defaults →
   retention value → legal hold → diagnostics → dashboard → compliance). US4 precedes US5/US6 (they build on the
   retention model); US2's dashboard + US6's compliance share the `ComplianceService` (US6's `compute()` feeds US2's
   summary — T041 depends on T044/T046). Each story is independently testable; within a story, **tests precede
   implementation**.
4. **Client regen (Phase 9)** — after **all** contract-changing backend phases (US1–US6). One regen.
5. **Frontend (Phase 10)** — after the client regen (consumes the generated client; MSW lets pages test independently).
6. **Cross-cutting (Phase 11)** — after the surfaces exist (exercises the whole console).
7. **Final gates (Phase 12)** — last.

**Critical-path dependencies (within/across phases)**:

- T001 (extend the `Permission` union in `rbac.ts`) → T005 (the `Record<Permission, …>` `EXPECTED_MATRIX` in
  `rbac.test.ts` only typechecks once the union has the five new members).
- T007→T008→T009 (schema→relations→migrate); T010 (tenant-register) needs T007.
- T011 (`OrgDefaultsPort`) → T018/T020 (US1 service + resolver repoint).
- T026 (`RetentionService` + bounds) → T028 (the five adapters) → T029 (the five binding swaps).
- T028 adapters → the seam proofs T022/T023/T024.
- T033 (legal-hold service column-flip) → the precedence proof T030 (uses US4's org retention value to make data
  past-due).
- T044/T046 (`ComplianceService`) → T041 (dashboard consumes the health/checklist/openComplianceItems).
- T012 (`ServiceHealthReader`) + T037 (diagnostics composes 009 `AuditTimelineService`) → US3.
- **T048 (client regen)** depends on **all** owned controllers (T019, T027, T034, T038, T042, T047).
- All Phase-10 pages depend on T048 + their hook (T049) + MSW (T050) + i18n (T051).

**Parallelization**:

- **Setup**: T001–T006 are `[P]` across packages (distinct files), with **one intra-`@repo/shared` ordering
  constraint**: T005 (`rbac.test.ts`, the `Record<Permission, …>` matrix map) only typechecks once T001 (`rbac.ts`)
  has added the five members to the `Permission` union — land T001 with/before T005.
- **Foundational**: T011–T014 `[P]` after T007–T010.
- **Within each user story**: the test tasks are `[P]` (distinct spec files); the DTO task is `[P]`; the
  service→controller→wiring are sequential (same/adjacent files).
- **US4's five adapters (T028)** are internally `[P]` (five distinct files); the **five binding swaps (T029)** touch
  five distinct module files but are listed as one task for the acyclic-graph verification.
- **Frontend (Phase 10)**: T052–T056 + T058 are `[P]` (independent page files); T049/T050/T051 `[P]`; T057
  (dashboard) + T059 (routing/nav) are sequential against shared files.
- **Cross-cutting (Phase 11)**: T060–T064 all `[P]` (distinct test files).

## Implementation Strategy

**MVP-first (the P1 owned core)**: deliver Setup + Foundational + **US1 (org defaults) → US4 (retention value) → US5
(legal hold) → US3 (diagnostics) → US2 (dashboard)** — the five P1 user stories are the operational + compliance core
and the headline acceptance criteria (org-wide defaults that new meetings inherit; per-class retention the features
honor; legal hold that suppresses deletion; content-redacted support diagnostics; the org-scoped dashboard). Then
**US6 (health + compliance checklist, P2)** atop them, then the frontend + cross-cutting. Each user story is an
independently testable increment; the build-order obligations (the five filled retention seams + the org-default
precedence layer) are proven within US4/US5/US1 by tests driving the **unchanged** ports/resolver.

**Independent test criteria** (per story, from spec "Independent Test"): US1 — set defaults → a no-template meeting
inherits, template/per-meeting override, non-retroactive, audited, org-scoped. US4 — set per-class value → the
owning feature's due-time reflects it through the unchanged seam; bounds rejected; audited; org-scoped. US5 — place →
sweep skips past retention; lift → sweep deletes; audited; org-scoped. US3 — health + redacted timeline, no
bodies/files/media, crafted-request-proof, read-only, cross-tenant 404. US2 — org-scoped activity/counts/health/
summary, read-only, cross-tenant invisible. US6 — well-configured passes, degraded → ATTENTION + score drop,
server-computed, default-deny, org-scoped.

## Notes

- **[P]** = different files, no incomplete-task dependency. Verify the file path is not also edited by a concurrent
  task before running two `[P]` tasks together.
- Every owned config write is audited **in the same transaction** through the **existing 009 `AuditRecorder`** — the
  console authors **no** parallel audit store (FR-028).
- The five retention **port interfaces** and each owning feature's **sweeper** are **frozen** — 014 swaps only the
  **binding** (to an org-backed adapter) and supplies the **value/hold**; it never moves or rewrites a sweep (Article
  X; the build-order obligation).
- Diagnostics **force** the 009 SUPPORT redaction profile regardless of the caller's role (a support request only
  ever redacts MORE); the redaction is the existing 009 pure function at serialization (crafted-request-proof).
- The "audit trail intact" compliance check **composes** the 009 `AuditChainService.verify()` result — it **never**
  re-verifies (009 owns integrity).
- **Deferred dependencies** (recorded in plan.md): billing-settings section (015) + branding-settings section (017)
  are **seamed** (stub pages, present-and-populated-when-landed); the audit-log retention **deletion automation** is a
  later slice (014 administers the **value** with the `RETAIN` default now; nothing auto-deletes the trail);
  usage-heatmap/trend analytics is **feature 018** (not built). No in-scope work is skipped.
- Commit per phase/story for reviewable increments; the orchestrator owns all git state changes.
