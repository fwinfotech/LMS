# Tasks: Niche Workflow Templates

**Input**: Design documents from `specs/011-niche-templates/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `011-niche-templates`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and the plan's Constitution Check XV + the tasks note flag the **compliance-critical
paths** that carry the highest coverage including negatives: **(a)** the **one-action apply + snapshot**
(selecting a template applies the **full** config to a new meeting in one action and snapshots it onto the
meeting so a later template edit never rewrites history; a no-template meeting still gets plain defaults,
SC-001/SC-002/FR-005/FR-006); **(b)** the **required-step hard enforcement** as a security boundary (an
unsatisfied step **blocks** its dependent action with **409**, satisfying it **unblocks**, a **bypass is refused
+ recorded** with **403**, satisfaction is **idempotent**, and enforcement holds via the **seam's safe default**
even before 012/013 bind, SC-003/SC-004/SC-010/FR-014..FR-019); **(c)** the **four drop-in port replacements**
(for a meeting created from a template each consuming feature now reflects **the template's** slice through its
**unchanged** interface, while the **no-template path still returns the safe default** and each feature's own
invariants hold — host-override for share, non-empty canned/compliance for chat, record-by-default-ON-still-
surfaces-indicator+consent for recording, SC-005..SC-008/FR-009..FR-013); **(d)** the **config validate-on-write**
(every malformed config — unknown admission/layout/required-step type, out-of-range reminder offset, contradictory
posture, raw literal where an i18n key is required — is **rejected** with a localized reason so nothing invalid is
ever selectable, SC-009/FR-002); **(e)** **tenant isolation across every template surface** (no template /
selection / required-step event / clone / edit / audit of one org is observable or actionable by another;
select-foreign → **404**, SC-013/FR-025); **(f)** the **niche-aware UX** (a selected template drives the therapy
i18n keys via the **same** surfaces across verticals; all vertical-specific strings are internationalized en+hi,
SC-011/FR-020..FR-022); **(g)** **clone-and-edit** (an Admin clones + edits within the schema; a malformed edit is
rejected; a non-Admin is denied; meetings already created are unaffected, SC-012/FR-023/FR-024); and the
**tele-therapy end-to-end** + a **schema-extensibility** assertion (adding another vertical needs no migration,
SC-014/FR-001/FR-003). The template's "tests optional" rule is overridden. Within each user-story phase the API
test tasks come **first** and MUST fail before the implementation tasks make them pass. The four port drop-in
tests + the config-validation cross-field tests are co-located **unit** specs in `apps/api/src/**` (the 006
`chat-file-link-port.spec.ts` shape); everything else is integration over a booted Nest app (the 001–010
`apps/api/test/helpers.ts` pattern) against the dev Postgres, with the consent (012) / attendance (013) /
certificate / identity / reminder (016) / retention (014) / plan-limits (015) seams bound to their
**safe-default adapters** (or a test stub flipping "not satisfied" / "BLOCKED"). No live external service is
contacted (standing decisions).

> **AS-BUILT TEST MAP (round-1 fix).** The backend tests for this feature exercise the **real wired** resolver/
> adapters/required-step service over a booted Nest app (NO port override — proving the production DI graph), which
> is strictly stronger than the isolated stub-overriding unit specs originally sketched. The shipped files:
> - **T015** → `apps/api/src/meetings/meeting-template.port.spec.ts` (resolver drop-in unit, fake Prisma).
> - **T016** → `apps/api/test/us1-templates-apply.spec.ts` (one-action apply + snapshot + `template.selected` +
>   no-template path + cross-tenant 404 + the SC-014 seed assertion).
> - **T017** (snapshot immutability) → covered in `apps/api/test/templates-admin.spec.ts` ("clone + edit ... a
>   meeting from the original is unaffected" + the archive-survives case) and `us1-tele-therapy-e2e.spec.ts`.
> - **T026/T027/T028** (US2 enforce / audit / seam-default) → `apps/api/test/us2-required-steps-enforce.spec.ts`
>   (409 block + blocked event, satisfy → 200 + satisfied event, idempotent, BLOCKED-verdict → 403, INTAKE
>   RECORDED, default-deny) — the audit + seam-default assertions are folded in there + the e2e chain-intact check.
> - **T034/T035/T036** (the three drop-in adapters) → `apps/api/test/us4-template-adapters.spec.ts` (template
>   slice via the real adapters + the no-template safe-default path for all three, over the real wiring).
> - **T044** (niche UX) + **T055** (tele-therapy e2e + schema-extensibility) → `apps/api/test/us1-tele-therapy-e2e.spec.ts`.
> - **T045** (i18n coverage) → the web/admin locale tests + the config Zod's i18n-key enforcement
>   (`packages/shared/src/templates.test.ts`); the seed's keys live in `apps/web` + `apps/admin` locales (T046/T047).
> - **T048/T049** (clone/edit + config validate-on-write 422) → `apps/api/test/templates-admin.spec.ts`
>   (422 on unknown enum / contradictory posture / raw-literal-where-key; clone+edit+audit; auditor read-only 403).
> - **T054** (tenant isolation across every surface) → `apps/api/test/templates-admin.spec.ts` (get/clone/edit/
>   archive/list 404 cross-org) + `us1-templates-apply.spec.ts` (select-foreign → 404).
>
> **Round-1 WIRING FIX (the critical defect):** `MeetingsModule`/`MediaModule`/`ChatModule` now import
> `TemplatesModule` and repoint `MEETING_TEMPLATE_PORT`/`TEMPLATE_SHARE_POLICY_PORT`/`TEMPLATE_CHAT_POLICY_PORT`
> to the templates-owned adapters (T025/T041/T042 — previously left on the stubs); `app.module.ts` registers
> `TemplatesModule` directly (T023); `OrganizationsService.create()` invokes `TemplatesSeedService.ensureSeeded`
> so every org receives the MVP tele-therapy template (T053/SC-014); and a latent adapter bug was fixed — the three
> snapshot adapters parsed with the `.strict()` write-schema, which rejected the resolver's `vertical` superset
> field and silently returned the safe default forever; they now use the new `ResolvedSnapshotConfigSchema`
> (`.passthrough()`) so the template's slices actually apply.

**Organization**: Tasks are grouped by user story (US1–US5 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is a NEW `TemplatesModule`** (a 008/006/010
**sibling** under `apps/api/src/templates/`): it **REUSES — does not redefine** — the `AuditRecorder` port
(AuditModule, the live 009 hash-chained store — `template.*` events emit through the **unchanged** recorder and
are hash-chained there); the **public token-in-handler** pattern for the session required-step surface (the 002
`meeting_host`/`guest_session` token verified in-handler, raw `PrismaClient`, scoped by the token's `org` claim —
the 004/006/008/010 split); the `@OrgScoped` + `TenantPrismaService` + `@RequirePermission` pattern (the 008/010
admin shape) for the catalog / clone / edit; and the `AppException` typed-error envelope. New persistence is
**additive only** (`MeetingTemplate`, `MeetingRequiredStep` + 4 enums); **no existing model is rewritten** — only
back-relations are added to `Organization`/`Meeting`, and the `Meeting.appliedTemplateConfig`/`requiredSteps`
fields (already added by 002) are **populated**, not reshaped.

**This feature OWNS templates, the per-meeting required-step enforcement + audit, and the validated config
schema.** Per the orchestrator's owned-capability rule it **REPLACES the four template-policy stubs** features
002/005/006/008 each left behind — each a **drop-in** that consumes the interface **unchanged**, reshapes no
consuming model, and leaves the no-template path returning the safe default (the established `FILE_LINK_PORT`
repoint precedent: `apps/api/src/chat/chat.module.ts:58` already repoints to the files-owned
`FilesFileLinkAdapter`):

1. **002 `MEETING_TEMPLATE_PORT`** — `NoTemplateAdapter` (`apps/api/src/meetings/meetings.module.ts:64`) →
   `MeetingTemplateResolver`. A `templateId` resolves to the template's concrete config (002's
   `meetings.service.ts:119` already calls `resolve()` and `:206` already spreads the whole result into
   `appliedTemplateConfig` — verified); the no-template path returns `PLAIN_ORG_DEFAULTS`.
2. **005 `TEMPLATE_SHARE_POLICY_PORT`** — `HostOnlySharePolicyAdapter`
   (`apps/api/src/media/media.module.ts:96`) → `TemplateBackedSharePolicyAdapter`.
3. **006 `TEMPLATE_CHAT_POLICY_PORT`** — `DefaultChatPolicyAdapter` (`apps/api/src/chat/chat.module.ts:52`) →
   `TemplateBackedChatPolicyAdapter`.
4. **008 `RECORDING_TEMPLATE_POLICY_PORT`** — `DefaultRecordingTemplatePolicyAdapter`
   (`apps/api/src/recording/recording.module.ts:74`) → `TemplateBackedRecordingPolicyAdapter`.

The three meeting-keyed adapters (share/chat/recording) read the meeting's **`appliedTemplateConfig` snapshot**
via the **raw `PrismaClient`** (the 004/006/008 split — no `MeetingsModule` import, no cycle), so a later template
edit cannot retroactively change a meeting's resolved values (snapshot immutability — SC-002). The consent (012),
attendance (013), certificate/identity engines, reminder delivery (016), retention value + legal-hold (014), and
plan-tier gating (015) are all consumed via **ports/seams with safe defaults** (plan **Deferred dependencies**).
The **self-serve visual builder** and **per-practitioner overrides** are **V2 — NOT built**; **tele-law,
education, fitness** are **designed-for** (the schema supports them) but only **tele-therapy** ships fully for
MVP (the others are V1 content added without schema change).

**Build order within the feature is fixed by the plan's "Phase 2 — Task planning approach" + the tasks note**
("MVP: config schema + apply-on-create + enforce required steps + seed ONE vertical. Don't build all four; prove
the composition with one, then templatize."). The **MVP slice** ships first as **US1 (one-action apply + snapshot
+ the real `MeetingTemplateResolver` replacing 002's stub) → US2 (required-step hard enforcement + idempotent
satisfy + blocked-bypass, composing the consent seam) → US4 (the three meeting-keyed adapters + the four binding
repoints + the four drop-in tests) → US3 (niche-aware UX via i18n + config)** — with tenant isolation +
attribution woven through every surface as it is built, the **tele-therapy** template seeded and exercised
end-to-end, and a dedicated **tenant-isolation** suite. The **V1 slice** follows as **US5 (clone-and-edit + the
admin catalog editor)**. Phase numbering therefore sequences **US1 → US2 → US4 → US3 → US5** (the composition
spine before the enhancement). The frontend (the web picker + the admin catalog/editor) lands in a consolidated
frontend phase after the V1 backend so each surface is wired against the real (already-MSW-mockable) contract.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US5 — present only on user-story phase tasks; Setup / Foundational / Tenant-isolation /
  Polish carry none (per the checklist format), except the consolidated frontend tasks which are tagged by the
  story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI + regenerate
  `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this sequence so
  stories stay independently deliverable. The **apply** path adds **no** new endpoint (it rides 002's unchanged
  `POST …/meetings`), so US1 carries no client-regen of its own; the catalog + required-step endpoints (US2/US5)
  do.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's shared, no-behavior-change scaffolding. **No new runtime dependency is
introduced** — the four port replacements are DI rebindings, the audit emit reuses the unchanged 009 recorder,
and the config validator reuses the existing **Zod** dependency (already used by `packages/shared`). There are no
new env vars for this feature (no external service, no scheduler tick of its own — reminders ride 002/016).

- [X] T001 [P] Confirm no new env var or `.env.example` entry is required for feature 011 and record it: add a
  one-line "Feature 011 — niche templates: no new env (composition-only; no external service)" note to
  `apps/api/.env.example` under the existing feature blocks, so the absence is intentional and documented (the
  feature owns no port to a live service; the four replacements are in-process DI). No code change beyond the
  comment.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive Prisma schema + migration (timestamped **after** 010's `20260612040000_files`), the
tenant-model registration, the shared `MeetingTemplateConfigSchema` (Zod) + the `TEMPLATE_ACTIONS` audit catalog
+ the `template:read`/`template:manage` RBAC permissions, the error-code extensions, the typed template
audit-event constructors + the recorder allowlist widening, and the cross-feature consent seam consumed by the
required-step gate. Per the plan's Structure Decision this blocks **every** user story — no template behavior can
be built until the schema, the shared config Zod source, the audit catalog, the RBAC permissions, the error
codes, and the consent seam exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T002 Add the 4 new enums (`TemplateVertical` = `LEGAL|THERAPY|EDUCATION|FITNESS`, `TemplateStatus` =
  `ACTIVE|ARCHIVED`, `RequiredStepType` = `INTAKE|CONSENT|IDENTITY_CHECK|ATTENDANCE|CERTIFICATE`,
  `RequiredStepStatus` = `PENDING|SATISFIED|BLOCKED`) and the 2 new models (`MeetingTemplate`,
  `MeetingRequiredStep`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 011 — niche
  workflow templates" block, **exactly per [data-model.md](./data-model.md) §1–§2** — including every field and
  the precise scoping: `MeetingTemplate` (`id @default(uuid())` the **opaque identity** — templates are identified
  by id, never display name, so identically-named templates never collide, **FR-004**; `organizationId` the tenant
  boundary; `vertical TemplateVertical` — the explicit vertical type from which niche labels/prompts + per-vertical
  defaults resolve, **FR-004**; `name`; `description String?`; `status TemplateStatus @default(ACTIVE)`;
  `config Json` — the validated bundle; the attribution `createdByAccountId`; the clone lineage `clonedFromId
  String?` + the self-relation `clonedFrom`/`clones @relation("TemplateClone")`; `createdAt`/`updatedAt`;
  `@@unique([organizationId, vertical, name])` for the idempotent re-seed/upsert; `@@index([organizationId,
  status])` for the catalog list; `@@index([organizationId, vertical, status])` for per-vertical resolution),
  and `MeetingRequiredStep` (`id @default(uuid())`; `organizationId` tenant boundary; `meetingId`; `stepType
  RequiredStepType`; `status RequiredStepStatus @default(PENDING)`; the satisfaction-attribution columns reusing
  the **001 `AuditActorType`** enum — `satisfiedByActorType AuditActorType?`/`satisfiedByAccountId
  String?`/`satisfiedByGuestId String?`/`satisfiedAt DateTime?`; `satisfactionSource String?` the PII-free seam
  verdict; `createdAt`/`updatedAt`/`correlationId`; `@@unique([meetingId, stepType])` the **idempotency key**;
  `@@index([organizationId, meetingId])` the gate read; `@@index([meetingId, status])` the unsatisfied-step
  lookup) with `onDelete: Cascade` on the `meeting` relation. Additive only — no feature-001…010 model is altered
  in this task.
- [X] T003 Add the **back-relation fields only** (no scalar columns) to the existing `Organization` and
  `Meeting` models in `packages/database/prisma/schema.prisma` per data-model.md §3: on `Organization` —
  `meetingTemplates MeetingTemplate[]` and `meetingRequiredSteps MeetingRequiredStep[]`; on `Meeting` —
  `requiredStepStates MeetingRequiredStep[]`. **No existing `Meeting` field is added or changed** — `templateId`,
  `appliedTemplateConfig Json?`, and `requiredSteps String[]` already exist (added by 002) and are populated, not
  reshaped (Article XVI additive migration) (depends on T002).
- [X] T004 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name niche_templates`
  (filed with a **2026-06-12** timestamp prefix **`20260612050000_niche_templates`** so it sorts **after** 010's
  `20260612040000_files` — see the **build-order constraint** below), then regenerate the client
  (`pnpm --filter @repo/database generate`). **No append-only trigger tail is required** for these tables
  (data-model.md §8): `MeetingTemplate` is mutable by design (clone/edit) and `MeetingRequiredStep` evolves
  PENDING→SATISFIED by design — neither is an append-only ledger; the immutable historical fact is 002's
  `appliedTemplateConfig`/`requiredSteps` snapshot (a service invariant, asserted by the snapshot-immutability
  test T021), and the `template.*` audit events are append-only via 009. **Build-order constraint (Article
  XVI):** the migration timestamp prefix MUST sort **after** `20260612040000_files` because `MeetingTemplate`/
  `MeetingRequiredStep` FK `Organization` (001) + `Meeting` (002) and `MeetingRequiredStep` reuses the
  `AuditActorType` enum (001) — otherwise a fresh `prisma migrate deploy` fails with `relation "Meeting" does not
  exist`. Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order (not just `migrate
  status` against the dev DB); the quickstart §1 `migrate:reset --force` is the dev check (depends on T003).
- [X] T005 Register the 2 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts`
  (`MeetingTemplate`, `MeetingRequiredStep`) under a "Feature 011 — niche workflow templates (Article VII)"
  comment, and re-export the new model types + enums from `packages/database/src/index.ts` under a matching
  "Feature 011 — niche workflow templates" block (`TemplateVertical`, `TemplateStatus`, `RequiredStepType`,
  `RequiredStepStatus`; `type MeetingTemplate`, `type MeetingRequiredStep`) per data-model.md §6 (Article VII —
  the admin catalog/clone/edit/read surfaces go through the request-scoped tenant client that is forcibly
  org-scoped; the resolver + the three meeting-keyed adapters use the `org`-claim-scoped **raw** client, the
  004/006/008/010 split) (depends on T004).
- [X] T006 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert
  `organizationId` is injected on reads/writes for `meetingTemplate` and `meetingRequiredStep`, and that
  addressing another org throws `TenantIsolationError` (mirrors the 001–010 coverage) (depends on T005).

### Shared package (`packages/shared`)

- [X] T007 [P] Create the shared **`MeetingTemplateConfigSchema`** (Zod) + its derived TS types in new file
  `packages/shared/src/templates.ts` — the **single source** the resolver, the four adapters, the API DTOs, and
  the admin RHF form all consume, **exactly per [data-model.md](./data-model.md) §4**: a `z.object` with the base
  fields `admissionPolicy` (`z.enum(['WAITING_ROOM','OPEN','LOCKED'])` matching 003), `recordingDefault`
  (`z.boolean()`), `layoutMode` (`z.enum([...])` matching 004's modes — `'DEFAULT'|'SPEAKER'|'GRID'|…`),
  `reminderOffsetsMinutes` (`z.array(z.number().int().min(0)).nullable()` — sorted, deduped via `.transform`),
  `requiredSteps` (`z.array(z.enum(['INTAKE','CONSENT','IDENTITY_CHECK','ATTENDANCE','CERTIFICATE']))` — deduped,
  recognized types only); the `share` slice (`{ permissionMode: <ScreenSharePermissionMode enum>, preGrants?:
  z.array(z.string()).optional() }`); the `chat` slice (`{ announceMode: <ChatAnnounceMode enum>, cannedMessages:
  z.array(z.object({ id, labelKey, bodyKey, scope: z.enum(['ROOM','ANNOUNCEMENT']) })), compliancePrompts:
  <same shape> }` — `labelKey`/`bodyKey` are **i18n keys**, validated to look like keys not raw literals); the
  `recording` slice (`{ recordByDefault: z.boolean(), playbackAudience: z.array(z.string()), retentionDefaultDays:
  z.number().int().min(0).nullable(), consentNoticeKey: z.string() }`); and `filePermissionDefault`
  (`z.enum(['PRIVATE','HOST_AND_ADMIN'])`). Add a **`.superRefine`** encoding the **contradictory-posture** rules
  (data-model.md §4): reject if `recording.recordByDefault === true` but `requiredSteps` omits `CONSENT` for a
  consent-mandating vertical; reject if `admissionPolicy === 'OPEN'` for a waiting-room-mandating vertical; reject
  if a `share.preGrant`/`recording.playbackAudience` entry references an unknown role; reject if a canned/
  compliance `labelKey`/`bodyKey` is a raw literal rather than an i18n key. Export `MeetingTemplateConfigSchema`,
  the inferred `MeetingTemplateConfig` type, and a `ResolvedTemplateConfig` superset type alias that is
  structurally a superset of the 002 `ResolvedTemplateConfig` 5 fields (the resolver's return — research R2).
  Reuse the **existing** `ScreenSharePermissionMode` / `ChatAnnounceMode` enum sources if already exported from
  `@repo/shared`; otherwise mirror their string unions and add a test asserting they match the API enums.
- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `TEMPLATE_ACTIONS` const-array export (with a header
  comment mirroring the `RECORDING_ACTIONS`/`FILE_ACTIONS` blocks documenting the SYSTEM/denial/selection-always-
  audited semantics) containing exactly the actions from data-model.md §5: `template.created`, `template.cloned`,
  `template.updated`, `template.archived`, `template.selected`, `template.required_step_satisfied`,
  `template.required_step_blocked`; add the derived `TemplateAction` type (`(typeof TEMPLATE_ACTIONS)[number]`),
  and **widen the shared `AuditEventInput.action` field union** (currently `…| FileAction`) to include
  `TemplateAction` so the typed template constructors (T012) type-check against the port. NOTE: there is
  deliberately **no** `template.read`/`template.listed` entry (a catalog list / a required-step checklist
  self-read is not trust-relevant — the 004/006/008/010 convention) and **no** `template.clone_denied`/
  `template.*_denied` (a non-Admin manage attempt is the standard `access.denied`, the 001/002 convention).
  Compile-time type only — the API recorder's runtime allowlist is widened in T013.
- [X] T009 Re-export the `TEMPLATE_ACTIONS` / `TemplateAction` additions and the `templates.ts` schema/types from
  `packages/shared/src/index.ts` (confirm they surface from the barrel alongside the already-exported
  `FILE_ACTIONS`/`RECORDING_ACTIONS`/`PERMISSIONS`); **and add the two RBAC permissions** to the catalog in
  `packages/shared/src/rbac.ts` — append `'template:read'` and `'template:manage'` to the `PERMISSIONS`
  const-array (a "Feature 011 — niche workflow templates" block mirroring the `file:read` entry at line 67), and
  grant them in `ROLE_PERMISSIONS`: `'template:read'` to **Owner, Admin, and the read-only Auditor** (the catalog
  read; auditor read-only, the 008/010 precedent) and `'template:manage'` to **Owner and Admin only** (clone/edit/
  archive/create — least privilege, C7). Confirm `'template:read'` is **absent** from `MUTATING_PERMISSIONS`/
  `PRIVILEGED_PERMISSIONS` (preserving the AUDITOR read-only invariant) and `'template:manage'` is **present** in
  `MUTATING_PERMISSIONS`. This is the single place the two permissions are defined — the admin controller (T052)
  + the select endpoint (T024) consume them; they are not created ad-hoc downstream (depends on T007, T008).
- [X] T010 [P] Extend the shared tests: in `packages/shared/src/index.test.ts` (the `FILE_ACTIONS` sibling
  block) assert `TEMPLATE_ACTIONS` contains exactly the 7 expected action strings + has no duplicates, that
  `TemplateAction` is assignable into the shared `AuditEventInput.action` union, and that `template.read`/
  `template.listed`/`template.clone_denied` are **deliberately absent**; **add a config-schema unit test**
  `packages/shared/src/templates.test.ts` asserting `MeetingTemplateConfigSchema` **accepts** a well-formed
  therapy config (the T020 seed shape) and **rejects** each malformed case with a field-path error (unknown
  admission policy, unknown layout, unrecognized required-step type, out-of-range/negative reminder offset, a
  `recordByDefault:true` + no `CONSENT` contradictory posture, an unknown role in `preGrants`/`playbackAudience`,
  a raw literal where a canned/compliance i18n key is required) — the pure validator coverage behind SC-009; and
  **extend the RBAC test** (`packages/shared/src/rbac.test.ts`, the `file:read` block) to assert `template:read`
  is granted to Owner/Admin/Auditor but **not** Host/Participant/Assistant and is absent from
  `MUTATING_PERMISSIONS`, and `template:manage` is granted to Owner/Admin but **not** Auditor/Host and is present
  in `MUTATING_PERMISSIONS` (depends on T009).

### API foundation — error codes, audit constructors, consent seam (`apps/api`)

- [X] T011 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the new
  codes from [contracts/errors.md](./contracts/errors.md) with their bound HTTP statuses: `TEMPLATE_CONFIG_INVALID`
  (**422** — a malformed `config` on create/clone/edit; the reason is field-specific + localized so the editor
  surfaces it), `TEMPLATE_NOT_FOUND` (**404** — unknown id / another org / ARCHIVED-when-selectable;
  cross-tenant is indistinguishable from nonexistent, the 001 convention), `REQUIRED_STEP_NOT_SATISFIED`
  (**409** — a gated action attempted while its step is PENDING; an invalid state transition, Article XII), and
  `REQUIRED_STEP_BYPASS_DENIED` (**403** — a forced skip / force-satisfy without the backing verdict). The reused
  `PERMISSION_DENIED` (403) and `VALIDATION_FAILED` (400/409 — incl. the `(org, vertical, name)` uniqueness
  conflict) keep their existing meanings and are **not** redefined; the existing global exception-filter envelope
  is reused unchanged.
- [X] T012 [P] Create typed template audit-event constructors in new file `apps/api/src/audit/template-events.ts`
  mirroring `apps/api/src/audit/recording-events.ts` / `file-events.ts`: one constructor per `TEMPLATE_ACTIONS`
  entry, each emitting through the existing `AuditRecorder` port and structurally excluding config bodies / private
  content (data-model.md §5 — facts/ids/labels only): `template.created` (actor creator, target `MeetingTemplate`,
  `newValue:{ vertical, name }`), `template.cloned` (actor Admin, target template, `newValue:{ clonedFromId,
  vertical, name }`), `template.updated` (actor Admin, target template, `newValue:{ changedFields: string[] }` —
  field names only, **never** bodies), `template.archived` (actor Admin, target template, `newValue:{}`),
  `template.selected` (actor creator, target `Meeting`, `newValue:{ templateId, vertical, requiredSteps: string[]
  }`), `template.required_step_satisfied` (actor the satisfier — ACCOUNT/GUEST/SYSTEM, target `Meeting`,
  `newValue:{ stepType, satisfactionSource }`), and `template.required_step_blocked` (actor the caller, target
  `Meeting`, `newValue:{ stepType, attemptedAction, reason }`). No token/secret, no config body, no private
  content in any payload (FR-008/FR-017) (depends on T008).
- [X] T013 Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the
  recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media + screen-share + chat + breakout +
  recording + file action arrays (the set at line 23) and throws `Unknown audit action` for anything absent. Add
  `...TEMPLATE_ACTIONS` (importing from `@repo/shared`, alongside `...FILE_ACTIONS` at line 34) so template events
  pass the allowlist at runtime. WITHOUT this, every `template.*` emission throws at runtime and all backend
  template tests fail. The `scrub()` PII/secret backstop is unchanged (depends on T008; must land in Foundational
  before any user-story backend phase emits a template audit event).
- [X] T014 [P] Create the **consent-gate seam port** `apps/api/src/templates/consent-gate.port.ts` for the
  required-step gate to compose, per the plan's **Deferred dependencies** table (the 012 seam): the
  `TemplateConsentGatePort` interface (`evaluateForRequiredStep({ meetingId, stepType }): Promise<{ outcome:
  'ALLOWED' | 'BLOCKED'; source: string }>`) + a `TEMPLATE_CONSENT_GATE_PORT` symbol + the default
  `AllowAfterNoticeTemplateConsentGateAdapter` returning `{ outcome: 'ALLOWED', source: 'ALLOWED' }` (the safe
  default — the consent step is SATISFIED when the gate returns ALLOWED after the surface shows the template's
  niche consent notice; a `BLOCKED` verdict keeps the step PENDING and refuses the gated action). Document: **012
  REPLACES this binding without an interface change** (FR-019/SC-010); the real per-participant versioned consent
  verdict flows into the required-step state without reshaping this feature. Validate the result at the port
  boundary before use (Article XVII). (Attendance/certificate/identity require **no** port — their safe-default
  verdict is the in-service `'RECORDED'` source, T031.)

**Checkpoint**: Schema migrated (after 010) + tenant-scoped (T002–T006), the shared `MeetingTemplateConfigSchema`
+ `TEMPLATE_ACTIONS` catalog + the `template:read`/`template:manage` RBAC permissions + their tests (T007–T010),
the error codes (T011), the typed template audit constructors + the runtime recorder allowlist widened (T012/
T013), and the consent-gate seam with its safe default (T014) — user-story phases can begin.

---

## Phase 3: User Story 1 — One-action apply + snapshot, via the real resolver replacing 002's stub (Priority: P1) 🎯 MVP (the composition spine, sequenced first)

**Goal**: A practitioner selects a template when creating a meeting and **all** of the template's defaults are
applied to the new meeting in **one action** (admission, recording default + consent notice, layout/mode, share
default, chat policy + canned/compliance sets, file-permission defaults, reminder flow) and the **required-steps**
list is recorded — with **no per-setting manual toggling**. The resolved config is **snapshotted** onto the
meeting at creation (002's `appliedTemplateConfig`/`requiredSteps`) so a later template edit never rewrites it; a
meeting created **without** a template gets the org's **plain defaults**; the selection is **audited**; and a
**second org** can never select the template. This is delivered by the **real `MeetingTemplateResolver`**
replacing 002's `NoTemplateAdapter` — the interface + 002's model are unchanged.

**Independent Test** (spec US1): seed the tele-therapy template for an org, then `POST /orgs/:orgId/meetings`
with `templateId` → the created meeting's `appliedTemplateConfig` carries the **full** config, `requiredSteps =
['INTAKE','CONSENT']`, `admissionPolicy = WAITING_ROOM`, and the share/chat/recording slices, with one
`MeetingRequiredStep` row per declared step (PENDING) + a `template.selected` audit event; a `POST …/meetings`
with **no** `templateId` → plain defaults, no required-step rows, no `template.selected`; a later edit of the
template does **not** change the earlier meeting (snapshot immutability); org B cannot select org A's template
(404).

**Why first** (plan Phase 2 sequence + tasks note "apply-on-create = MVP"): one-action application of a
vertical's full default set is the **core value proposition and headline differentiator** and the concrete
fulfillment of 002's own promise ("a meeting created from a vertical template inherits that template's
defaults"). Every other story (enforcement, the other three adapters, niche UX, clone/edit) composes on the
resolver + the snapshot. **CRITICAL PATH (one-action apply + snapshot + the 002 stub replacement + the
no-template path).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T015 [P] [US1] Unit drop-in test `apps/api/src/meetings/meeting-template.port.spec.ts` (the 006
  `chat-file-link-port.spec.ts` shape; CRITICAL PATH, SC-005, FR-009/FR-013) for the real `MeetingTemplateResolver`
  bound to `MEETING_TEMPLATE_PORT`: assert `resolve(orgId, null)` returns `PLAIN_ORG_DEFAULTS` **verbatim** (the
  no-template path); `resolve(orgId, <a seeded therapy template id>)` returns a **structural superset** of
  `ResolvedTemplateConfig` — the 5 interface fields reflect the template (`admissionPolicy: 'WAITING_ROOM'`,
  `recordingDefault: false`, `layoutMode: 'SPEAKER'`, `reminderOffsetsMinutes: [1440,60]`, `requiredSteps:
  ['INTAKE','CONSENT']`) **plus** the `share`/`chat`/`recording`/`filePermissionDefault` slices; `resolve(orgId,
  <nonexistent>)`, `resolve(orgId, <another org's template id>)`, and `resolve(orgId, <ARCHIVED template id>)`
  each surface a not-found outcome the caller maps to **404 `TEMPLATE_NOT_FOUND`** (FR-007); and the
  `MeetingTemplatePort` **interface signature is unchanged** (the `resolve(organizationId, templateId)` shape).
- [X] T016 [P] [US1] Integration test `apps/api/test/us1-templates-apply.spec.ts` (CRITICAL PATH, SC-001,
  FR-005/FR-006/FR-008; US1-AS1/AS3/AS4) over a booted Nest app: seed the tele-therapy template for org A;
  **US1-AS1 (one-action apply)** — `POST /orgs/:orgId/meetings { …, templateId }` → 201, and the created meeting
  has `appliedTemplateConfig` carrying the **full** resolved config (admission, recording default + the
  `recording.consentNoticeKey`, layout/mode, share, chat announce + non-empty canned/compliance, file default,
  reminder offsets), `requiredSteps = ['INTAKE','CONSENT']`, `admissionPolicy = WAITING_ROOM`, and **one
  `MeetingRequiredStep` row per declared step** in `PENDING` (the gate's source of truth) — all in **one** create
  call with no per-setting toggling; **US1-AS4 (audited)** — a `template.selected` event (`{ templateId, vertical:
  'THERAPY', requiredSteps }`) is recorded through the shared recorder **in addition to** 002's unchanged
  `meeting.created`; **US1-AS3 (no-template path)** — `POST …/meetings` with **no** `templateId` → the meeting
  gets plain defaults (`appliedTemplateConfig` = `PLAIN_ORG_DEFAULTS`), **no** `MeetingRequiredStep` rows, and
  **no** `template.selected` event; **idempotency (Article XII)** — 002's create is already idempotent; assert a
  retried create (same idempotency key) does not create duplicate required-step rows or a second `template.selected`.
- [X] T017 [P] [US1] Integration test `apps/api/test/templates-snapshot-immutability.spec.ts` (CRITICAL PATH,
  SC-002, FR-006/FR-024; US1-AS2) — create a meeting from the seeded therapy template (capturing its
  `appliedTemplateConfig` + `requiredSteps` + the required-step rows), then **edit** the template (e.g. change a
  reminder offset + flip a chat canned message) via `PATCH /orgs/:orgId/templates/:id`, then assert the
  **earlier** meeting's `appliedTemplateConfig`, `requiredSteps`, and `MeetingRequiredStep` rows are **unchanged**
  (the snapshot is a stable historical fact — a later edit is non-retroactive); also assert that **archiving** the
  template does not change the earlier meeting's snapshot. (The three meeting-keyed adapters' snapshot-sourced
  immutability is additionally asserted in US4's T034; this test pins the meeting's own snapshot.) Depends on the
  US5 edit endpoint existing — if US5 is not yet built, drive the edit via `TemplatesAdminService.update()`
  directly (the service exists from T039) so this MVP assertion does not block on the V1 phase.

### Backend implementation for User Story 1

- [X] T018 [P] [US1] Create the resolver/required-step DTOs + wire enums in
  `apps/api/src/templates/dto/templates.dto.ts`: the wire enums (`TemplateVerticalDto`, `TemplateStatusDto`,
  `RequiredStepTypeDto`, `RequiredStepStatusDto` mirroring the Prisma enums), and the **read** projections used by
  US1 (`MeetingRequiredStepDto` = `{ meetingId, stepType, status, satisfiedAt }` for the gate/list views) — with
  **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata).
  The catalog create/clone/edit/list DTOs (US5) and the satisfy DTO (US2) are added to this same file in their
  phases; this task ships the enums + the required-step read shape US1's snapshot assertions and US2's gate
  consume.
- [X] T019 [P] [US1] Create `apps/api/src/templates/templates.mappers.ts` (the single DTO projection point for
  template / catalog-summary / required-step views): `toMeetingRequiredStepDto(row)` → `MeetingRequiredStepDto`
  (US1/US2), with the catalog `toTemplateSummaryDto`/`toTemplateDetailDto` projections (US5) added here in the
  admin phase — the only place template/step rows become DTOs so no handler hand-rolls a shape; **never** projects
  a config body into a summary list (depends on T018).
- [X] T020 [P] [US1] Create the idempotent tele-therapy **seed** `apps/api/src/templates/templates.seed.ts`:
  `ensureSeeded(orgId): Promise<void>` upserts (on `@@unique([organizationId, vertical, name])`) **one** ACTIVE
  `THERAPY` template named per the i18n key, with the **exact** config from quickstart §2 / data-model.md §4
  (validated by `MeetingTemplateConfigSchema` before write): `admissionPolicy: 'WAITING_ROOM'`, `recordingDefault:
  false`, `layoutMode: 'SPEAKER'`, `reminderOffsetsMinutes: [1440, 60]`, `requiredSteps: ['INTAKE','CONSENT']`,
  `share: { permissionMode: 'HOST_ONLY' }`, `chat: { announceMode: 'HOST_ONLY', cannedMessages: [<therapy
  i18n-key messages>], compliancePrompts: [<the "confirm consent" i18n-key prompt>] }`, `recording: {
  recordByDefault: false, playbackAudience: ['HOST','ADMIN'], retentionDefaultDays: null, consentNoticeKey:
  'session.recording.consent.telehealth' }`, `filePermissionDefault: 'PRIVATE'`. Re-running is a **no-op** (the
  upsert + the unique key — Article XII / R7). Emits `template.created` only on first insert. Reuses
  `MeetingTemplateConfigSchema` (T007) — **the canned/compliance/consent-notice values are i18n KEYS, never
  literals** (FR-022) (depends on T007, T012).
- [X] T021 [US1] Create the **real** `apps/api/src/templates/meeting-template.resolver.ts` —
  `MeetingTemplateResolver implements MeetingTemplatePort` (the drop-in replacing 002's `NoTemplateAdapter`,
  interface **unchanged**): `resolve(organizationId, templateId)` — `templateId === null` ⇒ return a fresh copy of
  `PLAIN_ORG_DEFAULTS` **verbatim** (the no-template path, SC-005); otherwise load the **ACTIVE**
  `MeetingTemplate` of `organizationId` with that id via the **raw `PrismaClient`** scoped by `organizationId`
  (the 004/006/008 split — no `TenantPrismaService`, no `MeetingsModule` import) — **not found / different org /
  ARCHIVED** ⇒ throw `AppException(TEMPLATE_NOT_FOUND, 404)` (the caller surfaces it; FR-007), found ⇒
  **defensively re-validate** `config` with `MeetingTemplateConfigSchema` (Article XVII) and return the **full**
  resolved object — the 5 `ResolvedTemplateConfig` interface fields **plus** the `share`/`chat`/`recording`/
  `filePermissionDefault` slices (the structural superset 002 spreads into `appliedTemplateConfig` at
  `meetings.service.ts:206` — research R2). Because 002 only reads the 5 fields and spreads the whole object, the
  extra slices land in the snapshot with **no** 002 code change. **Do not** create the required-step rows or emit
  `template.selected` here if the resolver cannot see the new meeting's id — instead expose a
  `recordSelection({ organizationId, meetingId, templateId, vertical, requiredSteps })` method on this resolver's
  owning service (T022) that 002 calls post-create, OR (preferred, no 002 change) have the resolver register the
  declared steps + the selection through a post-create hook invoked from the same create transaction; choose the
  approach that keeps `meetings.service.ts` **unchanged** and record which in a code comment (research R2/the
  apply contract §2.3) (depends on T020, T021's port file).
- [X] T022 [US1] Create `apps/api/src/templates/templates-selection.service.ts` (the required-step row creation +
  `template.selected` emission that the apply path triggers): `onMeetingCreatedFromTemplate({ organizationId,
  meetingId, templateId, resolvedConfig, correlationId })` — **idempotently** (guarded `createMany` with
  `skipDuplicates` on `@@unique([meetingId, stepType])`) insert one `MeetingRequiredStep` row (PENDING) per
  `resolvedConfig.requiredSteps`, and emit `template.selected` (`{ templateId, vertical, requiredSteps }`) **once**
  (guarded so a retried create does not double-emit — Article XII). This is invoked from the resolver's post-create
  hook (T021) so `meetings.service.ts` stays unchanged; the meeting-id is available because the hook runs after
  the meeting row is written in the same create flow. Raw `PrismaClient` org-claim scoping; reuses the T012
  `template.selected` constructor (depends on T021, T012).
- [X] T023 [US1] Create the new `apps/api/src/templates/templates.module.ts` (a 008/010 **sibling** module —
  NOT an extension of `MeetingsModule`/`ChatModule`): register `MeetingTemplateResolver` + `TemplatesSelectionService`
  + `TemplatesMappers` + `TemplatesSeedService` + the consent-gate port binding (`TEMPLATE_CONSENT_GATE_PORT` →
  `AllowAfterNoticeTemplateConsentGateAdapter`); `imports: [AuthModule, RbacModule, AuditModule]` so it injects
  the `TokenService` + the shared `AuditRecorder`. **Export** `MEETING_TEMPLATE_PORT` (bound to
  `MeetingTemplateResolver`) so `MeetingsModule` repoints to it (T025); the three meeting-keyed adapters +
  controllers/services are added to this module in US2/US4/US5. Register `TemplatesModule` in
  `apps/api/src/app.module.ts` (after `RecordingModule`/`FilesModule`). Watch for cycles (plan note):
  `TemplatesModule` imports only `AuthModule`/`RbacModule`/`AuditModule` (all acyclic) and **does not** import the
  four consuming modules (it only exports adapters they consume) (depends on T021, T022, T014, T019, T020).
- [X] T024 [US1] Create the **picker list** endpoint surface on a new `apps/api/src/templates/templates-select.controller.ts`
  (or — **preferred, to avoid two controllers mapping the same `GET /orgs/:orgId/templates` path** — fold it into
  the admin controller created in **T052** as the single route with the conditional auth from
  [contracts/templates-select.md](./contracts/templates-select.md) §1; keep it a `@OrgScoped` route either way) per
  contracts/templates-select.md §1: `GET /orgs/:orgId/templates?selectable=true`
  → the **ACTIVE**-only catalog summary list (`id`, `vertical`, `name`, `description`, `requiredSteps[]`,
  `status: ACTIVE`) for whoever may select — **auth `meeting:create`** (so a Host can list selectable templates;
  `template:read` holders also see it, C7), `@OrgScoped` + `TenantPrismaService` (auto org-scoped), ARCHIVED
  excluded. This is the only US1 HTTP addition (the apply itself rides 002's unchanged `POST …/meetings`). (The
  full catalog read/get + create/clone/edit/archive land in US5's admin controller — T051 service / T052
  controller.) (depends on T019, T023).
- [X] T025 [US1] **Repoint 002's binding** (the `FILE_LINK_PORT` precedent): in
  `apps/api/src/meetings/meetings.module.ts` change the provider at line 64 from `{ provide: MEETING_TEMPLATE_PORT,
  useClass: NoTemplateAdapter }` to consume the **templates-owned** `MeetingTemplateResolver` — `import {
  TemplatesModule } from '../templates/templates.module.js'`, add `TemplatesModule` to `imports`, and either
  remove the local `{ provide: MEETING_TEMPLATE_PORT, … }` (letting the exported binding satisfy the injection) or
  rebind `{ provide: MEETING_TEMPLATE_PORT, useExisting: MeetingTemplateResolver }`. Leave the
  `MeetingTemplatePort` **interface unchanged** and `meetings.service.ts` **unchanged** (it already calls
  `resolve()` at :119 and spreads the result at :206 — Article XI). Keep `NoTemplateAdapter` in the codebase
  (it remains the documented safe default + is still used by the resolver's null path semantics); the binding
  simply no longer points at it. Verify the post-create hook (T021/T022) fires from the create flow so the
  required-step rows + `template.selected` are written. **Watch for a cycle**: `MeetingsModule` importing
  `TemplatesModule` while `TemplatesModule` imports only Auth/Rbac/Audit is acyclic; if Nest reports a cycle,
  apply `forwardRef` (the 008 `RecordingModule↔MediaModule` precedent) and record it in a comment (depends on
  T023).

**Checkpoint**: US1 — selecting a template applies the **full** config + records the required-steps list in
**one** create action, snapshotted immutably onto the meeting; the no-template path still yields plain defaults;
the selection is audited; a foreign template is not selectable; **002's `NoTemplateAdapter` is replaced by the
real `MeetingTemplateResolver`**. **The composition spine.** (The web picker lands in the consolidated frontend
phase; the apply path is already exercisable via the existing 002 endpoint.)

---

## Phase 4: User Story 2 — Required steps are hard-enforced and cannot be silently skipped (Priority: P1) 🎯 MVP (the compliance teeth, critical-path)

**Goal**: A template's required steps (e.g. **intake**, **consent-before-recording**) are **hard-enforced** at
their dependent lifecycle points: an **unsatisfied** step **blocks** the dependent action (recording cannot start
before consent; the gated lifecycle point cannot be passed before intake) with **409
`REQUIRED_STEP_NOT_SATISFIED`**; **satisfying** the step **unblocks** the action and is **audited**; a host
**cannot silently skip** a step — a bypass/force-satisfy is **refused (403 `REQUIRED_STEP_BYPASS_DENIED`) and
recorded**; satisfaction is **idempotent**; and enforcement holds **regardless of the consent/attendance backend**
(the seam's safe default still gates + records — SC-010).

**Independent Test** (spec US2): create a meeting from a template requiring `CONSENT`-before-recording + `INTAKE`,
then assert: an attempt to **start recording** before `CONSENT` is **refused (409)** + a `template.required_step_blocked`
event; `POST /session/:meetingId/required-steps/CONSENT/satisfy` → 200 SATISFIED + `template.required_step_satisfied`;
a retried start now proceeds; satisfying again is an **idempotent no-op** (no second event); a forced-satisfy where
the seam returns BLOCKED → **403** + a blocked event; the gating + recording hold under the **safe-default** seam
(no live 012/013).

**Why second (before the other three adapters)** (plan Phase 2 sequence + tasks note "enforce required steps =
MVP"): hard enforcement is the **compliance teeth** that make a template more than cosmetic defaults — the
difference between "configured nicely" and "we can prove the regulated workflow was followed." It composes on
US1's required-step rows + the consent seam and is the gate the recording-start path (US4's recording adapter)
must already respect. **CRITICAL PATH with negative tests (block, bypass-refused, idempotent, seam-default).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T026 [P] [US2] Integration test `apps/api/test/us2-required-steps-enforce.spec.ts` (CRITICAL PATH, SC-003,
  FR-015/FR-016/FR-018; US2-AS1/AS2/AS3/AS4) over a booted Nest app: create a meeting from a template requiring
  `CONSENT` + `INTAKE`; **US2-AS1 (consent gates recording start)** — attempt the **start-recording** path
  (008's surface) before `CONSENT` is satisfied → **409 `REQUIRED_STEP_NOT_SATISFIED`**, the start refused;
  **US2-AS2 (intake gates the lifecycle point)** — attempt the gated lifecycle point (per the contract,
  admit/start) before `INTAKE` → **409**; **US2-AS3 (satisfy unblocks + audits)** — `POST
  /session/:meetingId/required-steps/CONSENT/satisfy` → 200 `{ status: 'SATISFIED', satisfiedAt,
  satisfactionSource: 'ALLOWED' }` + a `template.required_step_satisfied` event (`{ stepType, satisfactionSource
  }`), then the start-recording retry **proceeds**; **US2-AS4 (no silent skip)** — a force-satisfy where the seam
  returns BLOCKED → **403 `REQUIRED_STEP_BYPASS_DENIED`** + a `template.required_step_blocked` event (`{ stepType,
  attemptedAction: 'satisfy', reason }`); **idempotency (FR-018)** — a second `satisfy` of the now-SATISFIED step
  → 200 same body, **no** second audit event, the gate stays open; default-deny — a non-host/staff token →
  **403 `PERMISSION_DENIED`**.
- [X] T027 [P] [US2] Integration test `apps/api/test/templates-required-step-audit.spec.ts` (CRITICAL PATH,
  SC-004, FR-017) — assert that **both** a satisfaction (`template.required_step_satisfied`) **and** a blocked
  bypass (`template.required_step_blocked`) are written through the **unchanged shared `AuditRecorder`** (the live
  009 hash-chained store), each identifying **which step / which meeting / by whom / when**, and that the
  satisfaction event carries the `satisfactionSource` and the blocked event carries `{ stepType, attemptedAction,
  reason }` — facts only, no private content; verify the events land in the hash chain (the 009 recorder is the
  same instance the other features use).
- [X] T028 [P] [US2] Integration test `apps/api/test/templates-seam-default-enforce.spec.ts` (CRITICAL PATH,
  SC-010, FR-019; US2-AS5, Edge Cases) — with the consent seam bound to a **test stub** that can flip
  `ALLOWED`/`BLOCKED`: assert that for a `CONSENT` step the gate **records and gates** via the safe default
  (ALLOWED-after-notice → SATISFIED + recorded) and that a BLOCKED verdict keeps it PENDING + refuses (the
  enforcement does **not** depend on 012 being live); and for an `ATTENDANCE` step (no backing port) the
  satisfaction is **recorded with `satisfactionSource: 'RECORDED'`** and gates its dependent action (the safe
  default) — proving the step is enforced + recorded before 013 binds, and that the seam would accept the real
  verdict without reshape.

### Backend implementation for User Story 2

- [X] T029 [P] [US2] Add the **satisfy** request DTO + the required-step list response DTO to
  `apps/api/src/templates/dto/templates.dto.ts`: `SatisfyRequiredStepDto` (`{ correlationId?: string }` — server
  stamps if absent, Article XIII; no private content) and `RequiredStepListDto` (`{ meetingId, steps:
  MeetingRequiredStepDto[] }`) per [contracts/required-steps.md](./contracts/required-steps.md) §2–§3 — explicit
  `@ApiProperty({ type })` on every property (depends on T018).
- [X] T030 [US2] Create the **required-step gate + satisfy** service
  `apps/api/src/templates/required-steps.service.ts` (the gate's read + the idempotent satisfy + the blocked-bypass
  refusal): **(a)** `requireSatisfied({ meetingId, stepType, attemptedAction, principal })` — the **gate** the
  consuming services call before a dependent action: read the `MeetingRequiredStep` row (raw client, org-claim
  scoped); if there is no such required step, **proceed** (the meeting was not created from a template, or that
  step is not required); if `status !== 'SATISFIED'`, **refuse** with `AppException(REQUIRED_STEP_NOT_SATISFIED,
  409)` **and** emit `template.required_step_blocked` (`{ stepType, attemptedAction, reason: 'not_satisfied' }`);
  if SATISFIED, proceed. **(b)** `satisfy({ meetingId, stepType, principal, correlationId })` — verify the
  host/staff token authorization (default-deny → 403 `PERMISSION_DENIED`); compose the backing verdict: for
  `CONSENT` call `TEMPLATE_CONSENT_GATE_PORT.evaluateForRequiredStep` (the 012 seam — ALLOWED/BLOCKED); for
  `ATTENDANCE`/`CERTIFICATE`/`IDENTITY_CHECK`/`INTAKE` use the safe-default source `'RECORDED'` (013/cert/identity
  seams); a **BLOCKED** verdict → `AppException(REQUIRED_STEP_BYPASS_DENIED, 403)` + `template.required_step_blocked`
  (`{ stepType, attemptedAction: 'satisfy', reason }`) — no silent skip (FR-016); **the row stays `PENDING`** on a
  refused bypass (do **not** write `status: 'BLOCKED'` — the `BLOCKED` enum is reserved, data-model.md §1.2/§7.2);
  an **ALLOWED/RECORDED** verdict
  → **idempotently** flip PENDING→SATISFIED (guarded `updateMany` `status: 'PENDING' → 'SATISFIED'` stamping
  `satisfiedByActorType`/`satisfiedBy*`/`satisfiedAt`/`satisfactionSource`/`correlationId`), and emit
  `template.required_step_satisfied` (`{ stepType, satisfactionSource }`) **only on the transition** (a re-satisfy
  of an already-SATISFIED step is a no-op returning the same body, **no** second event — FR-018). **(c)**
  `listSteps(meetingId, principal)` — the host UI checklist (not an audit action). Reuses the T012 constructors;
  raw `PrismaClient` org-claim scoping throughout (depends on T014, T012, T029).
- [X] T031 [US2] Create the **public required-step controller** `apps/api/src/templates/required-steps.controller.ts`
  (PUBLIC, the 002 `meeting_host`/`guest_session` token verified **in-handler** via `TokenService`, raw client
  scoped by the token's `org` claim — the 004/006/008/010 split, **never** `@OrgScoped`) per
  contracts/required-steps.md: `POST /session/:meetingId/required-steps/:stepType/satisfy` (`SatisfyRequiredStepDto`;
  200 the satisfied state; 404 `TEMPLATE_NOT_FOUND` if no such required step on this meeting; 403
  `PERMISSION_DENIED` / 403 `REQUIRED_STEP_BYPASS_DENIED`) and `GET /session/:meetingId/required-steps` (200
  `RequiredStepListDto`; a self-read is **not** audited). Register the controller + `RequiredStepsService` in
  `TemplatesModule` (T023's providers/controllers arrays). The `:stepType` path param is validated against the
  `RequiredStepType` enum (depends on T030, T023).
- [X] T032 [US2] **Wire the gate into the dependent action(s)** — compose `RequiredStepsService.requireSatisfied`
  at the right lifecycle points per contracts/required-steps.md §1, **without reshaping** the consuming services:
  in `apps/api/src/recording/recording.service.ts` the **start-recording** path calls `requireSatisfied({
  meetingId, stepType: 'CONSENT', attemptedAction: 'recording.start' })` **before** proceeding (the 409 refuses
  the start; 008's existing `recording.start_denied` + the new `template.required_step_blocked` both record); and
  the meeting/admission gated lifecycle point (the `INTAKE`/`IDENTITY_CHECK` gate) calls `requireSatisfied` for
  the prescribed step. To keep `RecordingModule` from a hard cycle with `TemplatesModule`, inject the gate via the
  **`TemplateConsentGatePort`-style seam** OR import `TemplatesModule` and use the exported `RequiredStepsService`
  with `forwardRef` if needed (the 008 precedent) — record the chosen wiring in a comment. **Only** the gate call
  is added; the consuming services' own invariants (008's indicator/consent flow) are unchanged (depends on T030,
  T023).

### API client regeneration (after US2 backend)

- [X] T033 [US2] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter
  @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`);
  commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The new `GET/POST
  /session/:meetingId/required-steps*` + the US1 `GET /orgs/:orgId/templates?selectable=true` operations surface
  for the web picker/checklist (depends on T031, T024).

**Checkpoint**: US2 — a template's required steps are hard-blocked until satisfied (409), satisfying unblocks +
audits, a bypass is refused + recorded (403), satisfaction is idempotent, and enforcement holds via the seam's
safe default before 012/013 land. **The compliance teeth.**

---

## Phase 5: User Story 4 — The remaining three template-policy stubs (005/006/008) now resolve real template config (Priority: P1) 🎯 MVP (the drop-in replacements, critical-path)

> **Scope note**: US4 in the spec covers **all four** stubs (002/005/006/008); 002's `MeetingTemplatePort`
> stub was already replaced in **US1/Phase 3** (T021/T025), so this phase delivers the **remaining three**
> meeting-keyed adapters (005 share, 006 chat, 008 recording). The checkpoint below confirms all four are then
> replaced (002 in US1; 005/006/008 here).

**Goal**: For a meeting created from a template, the three remaining consuming features now reflect **the
template's** slice through their **unchanged** interface (002 was already replaced in US1): 005's share default is
the template's posture (not always host-only), 006's chat policy carries the template's announce default +
**non-empty** canned/compliance sets (not empty/host-only), and 008's recording policy carries the template's
record-by-default / playback audience / retention default / **niche consent-notice key** (not the generic
default) — each a **drop-in** that **reshapes no model**, leaves the **no-template path returning the safe
default**, and preserves each feature's own invariants (host-override for share, consent-ownership for chat,
indicator+consent-flow for recording even when record-by-default is ON).

**Independent Test** (spec US4): for a meeting created from a template that sets non-default values, read each
consuming feature's resolved policy through its **unchanged** seam and confirm it reflects the template's slice
(read from the meeting's `appliedTemplateConfig` snapshot); for a meeting with **no** template confirm each
returns its original safe default; confirm a host's explicit share **override** still wins + is recorded; confirm
a record-by-default-ON template still surfaces 008's indicator + consent flow; confirm each interface signature +
each consuming model is unchanged.

**Why fourth (after the enforcement spine)** (plan Phase 2 sequence + tasks note "don't build all four; prove the
composition with one, then templatize"): with US1 (the resolver + snapshot) and US2 (enforcement) proven, the
remaining three adapters are the **templatize** step — each reads the now-populated snapshot and projects its
slice. They are the **explicit build-order obligation** (replace the 005/006/008 stubs). **CRITICAL PATH with
drop-in tests (template vs no-template, interface unchanged, own invariants).**

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T034 [P] [US4] Unit drop-in test `apps/api/src/media/template-share-policy.port.spec.ts` (the
  `chat-file-link-port.spec.ts` shape; CRITICAL PATH, SC-006, FR-010/FR-013) for `TemplateBackedSharePolicyAdapter`
  bound to `TEMPLATE_SHARE_POLICY_PORT`: with a meeting whose `appliedTemplateConfig` snapshot has a `share` slice
  → `defaultPolicyFor(meetingId)` returns `{ permissionMode, preGrants }` from the slice; with a meeting whose
  snapshot is **absent / has no `share` slice** → returns the **safe default** `{ permissionMode: 'HOST_ONLY' }`
  (the no-template path); the `TemplateSharePolicyPort` **interface is unchanged**; and the **host-override
  invariant** holds — the adapter only seeds the initial default, a host's later explicit change still overwrites
  the column + is recorded by 005 (assert via the screen-share service path that an override after the templated
  default wins). Also assert **snapshot-sourced immutability** — editing the template after the meeting was
  created does **not** change `defaultPolicyFor`'s result (it reads the snapshot, not the live template — SC-002).
- [X] T035 [P] [US4] Unit drop-in test `apps/api/src/chat/template-chat-policy.port.spec.ts` (CRITICAL PATH,
  SC-007, FR-011/FR-013) for `TemplateBackedChatPolicyAdapter` bound to `TEMPLATE_CHAT_POLICY_PORT`: with a
  meeting whose snapshot has a `chat` slice → `defaultPolicyFor(meetingId)` returns the template's `announceMode`
  + **non-empty** `cannedMessages`/`compliancePrompts` mapped to the port's `{ id, label, body, scope }` shape
  where `label`/`body` carry the **i18n keys** (FR-022); with no snapshot/slice → the **safe default** `{
  announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] }`; the interface is unchanged; and
  **consent ownership is unchanged** — the adapter only supplies the prompt set, **012 owns acceptance** (assert
  no consent is captured here). Also assert snapshot-sourced immutability (edit-after-create does not change the
  result — SC-002).
- [X] T036 [P] [US4] Unit drop-in test `apps/api/src/recording/recording-template-policy.port.spec.ts` (CRITICAL
  PATH, SC-008, FR-012/FR-013) for `TemplateBackedRecordingPolicyAdapter` bound to
  `RECORDING_TEMPLATE_POLICY_PORT`: with a meeting whose snapshot has a `recording` slice → `policyFor(meetingId)`
  returns `{ recordByDefault, playbackAudience, retentionDefaultDays, consentNoticeKey }` from the slice **plus**
  `vertical` from the snapshot (for 008's per-vertical retention default); with no snapshot/slice → the **safe
  default** `{ recordByDefault: false, playbackAudience: ['HOST','ADMIN'], retentionDefaultDays: null,
  consentNoticeKey: 'session.recording.consent.generic', vertical: null }`; the interface is unchanged; the
  recording/consent/access/retention **model is not reshaped** (relabel = i18n only); and a **record-by-default
  -ON** snapshot **still surfaces 008's indicator + consent flow** (assert the adapter supplies a default, never
  a silent record — FR-012/SC-008). Also assert snapshot-sourced immutability (SC-002).

### Backend implementation for User Story 4

- [X] T037 [P] [US4] Create `apps/api/src/templates/template-backed-share-policy.adapter.ts` —
  `TemplateBackedSharePolicyAdapter implements TemplateSharePolicyPort` (the drop-in replacing 005's
  `HostOnlySharePolicyAdapter`, interface **unchanged**): `defaultPolicyFor(meetingId)` reads
  `Meeting.appliedTemplateConfig` via the **raw `PrismaClient`** (scoped by the meeting row's own org — no
  `MeetingsModule` import, the 004/006/008 split), defensively validates with `MeetingTemplateConfigSchema` at the
  boundary (Article XVII), and returns `{ permissionMode: config.share.permissionMode, preGrants:
  config.share.preGrants }` when a `share` slice is present, else the safe default `{ permissionMode: 'HOST_ONLY'
  }`. No host-override path is touched (005 owns it) (depends on T007).
- [X] T038 [P] [US4] Create `apps/api/src/templates/template-backed-chat-policy.adapter.ts` —
  `TemplateBackedChatPolicyAdapter implements TemplateChatPolicyPort` (the drop-in replacing 006's
  `DefaultChatPolicyAdapter`, interface **unchanged**): `defaultPolicyFor(meetingId)` reads the snapshot via the
  raw client, validates with Zod, and when a `chat` slice is present maps the config's i18n-key-based
  `cannedMessages`/`compliancePrompts` into the port's `{ id, label, body, scope }` shape (with `label`/`body`
  carrying the i18n keys `labelKey`/`bodyKey` — the surface resolves them per locale, FR-022) and `announceMode`
  ← `config.chat.announceMode`; else the safe default `{ announceMode: 'HOST_ONLY', cannedMessages: [],
  compliancePrompts: [] }`. Captures **no** consent (012 owns acceptance) (depends on T007).
- [X] T039 [P] [US4] Create `apps/api/src/templates/template-backed-recording-policy.adapter.ts` —
  `TemplateBackedRecordingPolicyAdapter implements RecordingTemplatePolicyPort` (the drop-in replacing 008's
  `DefaultRecordingTemplatePolicyAdapter`, interface **unchanged**): `policyFor(meetingId)` reads the snapshot via
  the raw client, validates with Zod, and when a `recording` slice is present returns `{ recordByDefault,
  playbackAudience, retentionDefaultDays, consentNoticeKey }` from `config.recording` plus `vertical` from the
  snapshot's vertical; else the safe default `{ recordByDefault: false, playbackAudience: ['HOST','ADMIN'],
  retentionDefaultDays: null, consentNoticeKey: 'session.recording.consent.generic', vertical: null }`. **No
  model reshape** — the niche delta is the `consentNoticeKey` (i18n only); even `recordByDefault: true` leaves
  008's indicator + consent flow intact (depends on T007).
- [X] T040 [US4] Register the three new adapters in `TemplatesModule` (T023's providers) and **export** the three
  port symbols bound to them — `{ provide: TEMPLATE_SHARE_POLICY_PORT, useClass: TemplateBackedSharePolicyAdapter
  }`, `{ provide: TEMPLATE_CHAT_POLICY_PORT, useClass: TemplateBackedChatPolicyAdapter }`, `{ provide:
  RECORDING_TEMPLATE_POLICY_PORT, useClass: TemplateBackedRecordingPolicyAdapter }` — so the three consuming
  modules can repoint to them (importing the port symbols from their existing locations in `media/`/`chat/`/
  `recording/`, the same symbol the consumers inject). The adapters read the snapshot via the raw global
  `PrismaClient`, so no consuming-module import is needed inside `TemplatesModule` (no cycle) (depends on T037,
  T038, T039, T023).
- [X] T041 [US4] **Repoint 005's binding** (the `FILE_LINK_PORT` precedent): in `apps/api/src/media/media.module.ts`
  change the provider at line 96 from `{ provide: TEMPLATE_SHARE_POLICY_PORT, useClass: HostOnlySharePolicyAdapter
  }` to consume the templates-owned adapter — `import { TemplatesModule }`, add it to `imports`, and rebind
  `{ provide: TEMPLATE_SHARE_POLICY_PORT, useExisting: TemplateBackedSharePolicyAdapter }` (or remove the local
  provider so the exported binding satisfies the injection). Leave the `TemplateSharePolicyPort` **interface** +
  `screen-share.service.ts` **unchanged** (Article XI); keep `HostOnlySharePolicyAdapter` in the codebase as the
  documented safe default. Apply `forwardRef` only if Nest reports a cycle (record it) (depends on T040).
- [X] T042 [US4] **Repoint 006's binding**: in `apps/api/src/chat/chat.module.ts` change the provider at line 52
  from `{ provide: TEMPLATE_CHAT_POLICY_PORT, useClass: DefaultChatPolicyAdapter }` to the templates-owned
  adapter (`import { TemplatesModule }` — note `ChatModule` already imports `FilesModule` for the FILE_LINK_PORT
  repoint, so adding `TemplatesModule` is the same established pattern; rebind `useExisting:
  TemplateBackedChatPolicyAdapter`). Leave the interface + `chat.service.ts`/`chat-control.service.ts` **unchanged**;
  keep `DefaultChatPolicyAdapter` as the documented safe default (depends on T040).
- [X] T043 [US4] **Repoint 008's binding**: in `apps/api/src/recording/recording.module.ts` change the provider
  at lines 73–76 from `{ provide: RECORDING_TEMPLATE_POLICY_PORT, useClass:
  DefaultRecordingTemplatePolicyAdapter }` to the templates-owned adapter (`import { TemplatesModule }`; rebind
  `useExisting: TemplateBackedRecordingPolicyAdapter`). Leave the interface + `recording.service.ts` **unchanged**
  (008's indicator/consent flow is untouched); keep `DefaultRecordingTemplatePolicyAdapter` as the documented safe
  default. `RecordingModule` already uses `forwardRef(() => MediaModule)`; apply `forwardRef` to `TemplatesModule`
  only if a cycle is reported (depends on T040).

**Checkpoint**: US4 — for a meeting created from a template, 005's share / 006's chat / 008's recording defaults
all reflect **the template's** slice through their **unchanged** interfaces (reading the immutable snapshot),
while the no-template path still returns each safe default and each feature's own invariants hold. **All four
template-policy stubs are now replaced (002 in US1; 005/006/008 here).**

---

## Phase 6: User Story 3 — Selecting a template changes the labels, defaults, and prompts to match the vertical (Priority: P1) 🎯 MVP (niche-aware UX via i18n + config)

**Goal**: A selected template makes the meeting's surfaces speak the **vertical** — the consent notice is the
**telehealth** notice, chat offers **therapy** canned messages + a "confirm consent" prompt, the intake step is
therapy-labelled — sourced from the **template config + i18n**, with the **same underlying surfaces and mechanism
across verticals** (no divergent code path; the niche delta is i18n keys + the config) and **all** vertical-
specific strings internationalized (en + hi).

**Independent Test** (spec US3): create a meeting from the tele-therapy template and confirm the meeting's
surfaces present the **therapy-specific** keys (the telehealth `consentNoticeKey`, the therapy canned/compliance
sets, the therapy required-step labels) sourced from config + i18n; confirm the **same** surfaces (chat,
recording-consent, admission) are used (no per-vertical code path); confirm all vertical strings are i18n keys
(en + hi present); and confirm a different vertical's template would change only labels/defaults/prompts.

**Why P1 but after US4** (plan Phase 2 sequence): niche UX is a core acceptance criterion (Article II — no
generic-only core screens) realized via **i18n + config**, riding on US1's applied snapshot + US4's adapters
(which already carry the niche keys). It is largely **assertion + i18n-key** work over the mechanism US1/US4
build, so it sequences here.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T044 [P] [US3] Integration test `apps/api/test/us3-templates-niche-ux.spec.ts` (SC-011, FR-020/FR-021/FR-022;
  US3-AS1/AS2/AS4) over a booted Nest app: create a meeting from the tele-therapy template and assert the **chat
  policy** (via 006's seam → T038) returns the **therapy** canned/compliance i18n keys (not empty/generic), the
  **recording policy** (via 008's seam → T039) returns `consentNoticeKey:
  'session.recording.consent.telehealth'` (the niche key replacing 008's generic default — US3-AS4), and the
  required-step labels resolve to therapy keys; **same-mechanism assertion (US3-AS2)** — the resolved values come
  from the meeting's snapshot via the **same** adapters a hypothetical second vertical would use (no separate code
  path — assert by creating a meeting from a **second seeded vertical** template fixture and confirming only the
  i18n keys/config differ, the adapter classes + the read path are identical); **i18n-key assertion (US3-AS3)** —
  every vertical-specific string surfaced (canned/compliance `labelKey`/`bodyKey`, `consentNoticeKey`,
  required-step labels) is an i18n **key**, never a raw literal (the config Zod already rejects literals — assert
  the surfaced values match the `^[a-z0-9.]+$`-style key shape).
- [X] T045 [P] [US3] i18n-coverage check `apps/api/test/templates-i18n-coverage.spec.ts` (SC-011, FR-022) —
  assert that **every** template-driven i18n key the tele-therapy seed (T020) emits (the canned/compliance
  `labelKey`/`bodyKey`, the `consentNoticeKey`, the required-step labels, the template name/description keys) has
  a resolution in **both** `apps/web/src/locales/en.ts` and `apps/web/src/locales/hi.ts` (and the admin locales
  for the catalog strings) — no key is missing in either locale (the cross-cutting vernacular-first requirement).
  This test reads the seed's key set + the locale files and fails on any gap.

### Backend / shared implementation for User Story 3

- [X] T046 [US3] Add the therapy niche **i18n keys** to `apps/web/src/locales/en.ts` and
  `apps/web/src/locales/hi.ts` under a `templates.*` + therapy block: the template name/description keys, the
  `session.recording.consent.telehealth` consent-notice text, the therapy chat canned-message `labelKey`/`bodyKey`
  pairs and the "confirm consent" compliance-prompt keys, and the required-step label keys
  (`templates.requiredStep.intake`, `…consent`, `…identityCheck`, `…attendance`, `…certificate`) — **both**
  locales, no literal left untranslated (FR-022). The exact key strings MUST match those the seed (T020) writes
  into the config so the surfaces resolve them. (The generic/fallback keys for non-therapy verticals are V1
  content; only therapy ships fully — but the **labels** for all five required-step types are added now since the
  therapy template uses INTAKE+CONSENT and the schema admits the rest.) (depends on T020).
- [X] T047 [US3] Add the matching catalog/admin i18n keys to `apps/admin/src/locales/en.ts` and
  `apps/admin/src/locales/hi.ts` under an admin `templates.*` block (catalog column headers, the editor field
  labels, the per-vertical template name/description, the validation-reason surfacing strings for
  `TEMPLATE_CONFIG_INVALID`) — both locales (FR-022/FR-026). The picker/editor frontends (consolidated frontend
  phase) consume these (depends on T020).

**Checkpoint**: US3 — a selected template drives the therapy i18n keys (consent notice, canned/compliance,
required-step labels) through the **same** surfaces a second vertical would use, and every vertical-specific
string is internationalized en + hi. **Niche-aware UX via i18n + config (no divergent logic).**

---

## Phase 7: User Story 5 — An Admin clones and edits an org-level template (Priority: P2) 🚀 V1 (the admin catalog + clone/edit)

**Goal**: An Admin **clones** an org template and **edits** the copy **within the validated schema** (a malformed
edit is **rejected** with a localized reason), the actions are **org-scoped** and **recorded**, **meetings
already created are unaffected** (their config was snapshotted), and a **non-Admin** is **denied**.

**Independent Test** (spec US5): as an Admin, clone the seeded therapy template + edit the copy (e.g. change a
reminder offset) → 200; a malformed edit (unknown admission policy / unrecognized required step / contradictory
posture) → **422 `TEMPLATE_CONFIG_INVALID`** with a localized reason; the clone/edit are org-scoped (org B cannot
see/edit) + recorded (`template.cloned`/`template.updated`); a meeting already created from the original is
**unaffected**; a non-Admin clone/edit → **403** + `access.denied`.

**Why V1/P2** (plan Scale/Scope + tasks note): clone-and-edit is the V1 step toward customer self-service,
building on the MVP application/enforcement/resolution core (US1–US4). It is high-value but not MVP-critical —
hence P2.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T048 [P] [US5] Integration test `apps/api/test/us5-templates-clone-edit.spec.ts` (SC-012, FR-023/FR-024;
  US5-AS1..AS6) over a booted Nest app: **US5-AS1 (clone)** — as an Admin, `POST /orgs/:orgId/templates/:id/clone
  { name?, description? }` → 201 a new org-scoped template (a copy of the source `config`, `clonedFromId = :id`, a
  new id, `status: ACTIVE`) + a `template.cloned` event; **US5-AS2 (edit + validate-on-write)** — `PATCH
  /orgs/:orgId/templates/:id { config }` with a valid edit → 200 + `template.updated` (`{ changedFields }`), and
  a **malformed** edit (unknown admission policy / unrecognized required-step type / `recordByDefault:true` + no
  `CONSENT` contradictory posture / a raw literal where an i18n key is required) → **422 `TEMPLATE_CONFIG_INVALID`**
  with a field-specific localized reason; **US5-AS3 (non-retroactive)** — a meeting created from the template
  **before** the edit keeps its snapshotted config + required steps (assert unchanged after the edit — the SC-002
  link); **US5-AS4 (recorded)** — clone + edit each recorded with actor/target/time; **US5-AS5 (non-Admin
  denied)** — a Host/Participant token attempting clone/edit → **403 `PERMISSION_DENIED`** + `access.denied`;
  **idempotency** — archiving an already-ARCHIVED template (`POST …/:id/archive`) is a no-op (Article XII).
- [X] T049 [P] [US5] Integration test `apps/api/test/templates-config-validation.spec.ts` (CRITICAL PATH, SC-009,
  FR-002) over a booted Nest app — the **create/edit validate-on-write boundary**: `POST /orgs/:orgId/templates`
  with a well-formed therapy `config` → 201; and **each** malformed case → **422 `TEMPLATE_CONFIG_INVALID`** with
  a localized, field-specific reason and **nothing stored**: unknown `admissionPolicy`, unknown `layoutMode`,
  unrecognized `requiredSteps` entry, out-of-range/negative `reminderOffsetsMinutes`, a contradictory posture
  (`recording.recordByDefault: true` without `CONSENT` for the therapy vertical; `admissionPolicy: 'OPEN'` for a
  waiting-room-mandating vertical), an unknown role in `share.preGrants`/`recording.playbackAudience`, and a raw
  literal where a canned/compliance/consent i18n key is required. Confirms the Zod schema (T007) is enforced at
  the HTTP boundary so an invalid template can **never** be selected.

### Backend implementation for User Story 5

- [X] T050 [P] [US5] Add the catalog **create/clone/edit** DTOs to `apps/api/src/templates/dto/templates.dto.ts`:
  `CreateTemplateDto` (`{ vertical: TemplateVerticalDto, name, description?, config: <validated by Zod at the
  service> }`), `CloneTemplateDto` (`{ name?, description? }`), `UpdateTemplateDto` (`{ name?, description?,
  config? }` — `config` re-validated **in full** when present), and the catalog query DTO (`{ status?, vertical?,
  selectable? }`) per [contracts/templates-admin.md](./contracts/templates-admin.md) — explicit `@ApiProperty({
  type })` on every property; the global `ValidationPipe` (whitelist + forbidNonWhitelisted) handles the envelope,
  the **`config` body is validated by `MeetingTemplateConfigSchema`** in the service (the 422 boundary, T051)
  (depends on T018).
- [X] T051 [US5] Create `apps/api/src/templates/templates-admin.service.ts` (catalog CRUD/clone/edit/archive via
  `TenantPrismaService`, Zod validate-on-write, audit): `list({ orgId, status?, vertical?, selectable? })` →
  org-scoped summaries (ACTIVE-only when `selectable`); `get(orgId, id)` → the full template incl. `config` (404
  `TEMPLATE_NOT_FOUND` cross-org/unknown); `create({ orgId, dto, actor })` → **validate `dto.config` with
  `MeetingTemplateConfigSchema`** (throw `AppException(TEMPLATE_CONFIG_INVALID, 422)` with the field-specific
  reason on failure), insert (handling the `(org, vertical, name)` uniqueness conflict → `VALIDATION_FAILED`),
  emit `template.created`; `clone({ orgId, id, dto, actor })` → load the source (404 if not in org), copy its
  `config` (re-validate; apply name/description overrides; reject if an override invalidates → 422), set
  `clonedFromId`, insert, emit `template.cloned`; `update({ orgId, id, dto, actor })` → load (404), **re-validate
  the full `config` if present** (422 on malformed — an invalid template can never be selected), apply, emit
  `template.updated` (`{ changedFields }` — names only); `archive({ orgId, id, actor })` → set `status: ARCHIVED`
  (idempotent no-op if already archived), emit `template.archived`. All org-scoped at the data-access layer
  (`TenantPrismaService`); reuses the T012 constructors + the T019 mappers (depends on T007, T012, T019, T050).
- [X] T052 [US5] Create the **admin catalog controller** `apps/api/src/templates/templates-admin.controller.ts`
  (`@OrgScoped` + `TenantPrismaService` + `@RequirePermission`) per contracts/templates-admin.md: `GET
  /orgs/:orgId/templates` (`@RequirePermission('template:read')`; the `?selectable=true` view also allowed with
  `meeting:create` — fold the T024 select route here or keep it separate, but ensure the auth split is exactly
  C7), `GET /orgs/:orgId/templates/:id` (`template:read`), `POST /orgs/:orgId/templates` (`template:manage`;
  201; 422 `TEMPLATE_CONFIG_INVALID`), `POST /orgs/:orgId/templates/:id/clone` (`template:manage`; 201),
  `PATCH /orgs/:orgId/templates/:id` (`template:manage`; 200; 422), `POST /orgs/:orgId/templates/:id/archive`
  (`template:manage`; 200). A non-`template:manage` caller → **403 `PERMISSION_DENIED`** + the standard
  `access.denied` (the RBAC guard, the 001/002 convention); a foreign `:orgId`/`:id` → **404**. Register the
  controller + `TemplatesAdminService` in `TemplatesModule` (T023's arrays) (depends on T051, T023).

### API client regeneration (after US5 backend)

- [X] T053 [US5] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter
  @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The catalog
  `GET/POST/PATCH /orgs/:orgId/templates*` operations surface for the admin catalog + clone-and-edit editor
  (depends on T052).

**Checkpoint**: US5 — an Admin clones + edits an org template within the validated schema (a malformed edit
rejected with a localized reason), org-scoped + recorded, meetings already created unaffected, non-Admin denied.
**Customer self-service (V1).**

---

## Phase 8: Cross-cutting backend — tenant isolation + the tele-therapy end-to-end (after the surfaces exist)

**Purpose**: Prove tenant isolation across **every** template surface and the full tele-therapy path end-to-end +
the schema-extensibility guarantee — the suites that span surfaces built in US1–US5 (so they land after those
phases). Carries no `[Story]` label (cross-cutting).

- [X] T054 [P] Integration test `apps/api/test/templates-tenant-isolation.spec.ts` (CRITICAL PATH, SC-013,
  FR-025; Edge Cases) over a booted Nest app spanning **every** template surface with two orgs A and B: org B
  **cannot list** org A's templates (`GET /orgs/:orgA/templates` as B → **404**), **cannot get** one (`GET
  /orgs/:orgA/templates/:id` → 404), **cannot select** one (`POST /orgs/:orgB/meetings` with org A's `templateId`
  → **404 `TEMPLATE_NOT_FOUND`**, never applied — the select-foreign-refused case), **cannot clone/edit/archive**
  one (404/403), and **cannot read** org A's required-step states or audit (the `MeetingRequiredStep` rows +
  `template.*` events are org-scoped); and a cross-org `templateId` resolves as **not selectable** (the plain
  default is never a foreign template's config). Assert isolation is enforced at the **data-access layer**
  (`TenantPrismaService` for the admin surfaces; the org-claim-scoped raw client for the resolver + the three
  adapters + the required-step gate).
- [X] T055 [P] Integration test `apps/api/test/us1-tele-therapy-e2e.spec.ts` (CRITICAL PATH, SC-014; the MVP
  end-to-end) over a booted Nest app: seed the tele-therapy template, then run the **full** path — pick (`GET
  …/templates?selectable=true` shows the THERAPY template) → apply (`POST …/meetings` with `templateId` →
  `appliedTemplateConfig` carries waiting-room default + the telehealth `consentNoticeKey` + private file default
  + the `[1440,60]` reminder offsets + `requiredSteps: ['INTAKE','CONSENT']`, with the required-step rows) →
  adapters reflect the template (share/chat/recording via their seams) → required-step enforcement
  (start-recording before `CONSENT` → 409; satisfy → unblocks) → the no-show/attendance step is gated-and-recorded
  via the 013 safe default; **plus a schema-extensibility assertion** — constructing + validating a **second
  vertical's** config (e.g. a LEGAL template fixture with an `IDENTITY_CHECK` required step + confidentiality
  consent key) and writing it through `POST …/templates` succeeds **with no schema migration** (the one-JSON-config
  no-churn guarantee — adding a vertical is a code/seed change, not a migration). Confirms the MVP vertical ships
  fully and the schema admits 2–3 more verticals + a V2 builder.

**Checkpoint**: Backend complete — tenant isolation holds across every surface, and the tele-therapy template
runs the full apply→enforce→resolve path end-to-end with the schema proven extensible without migration.

---

## Phase 9: Frontend — the web picker + the admin catalog & clone-and-edit editor (consolidated, after the V1 backend)

**Purpose**: The `apps/web` template picker on meeting creation (replacing 002's placeholder free-text input) and
the new `apps/admin` template catalog + RHF/Zod clone-and-edit editor — all consuming `@repo/api-client` only
(Article XIX), HTTP **MSW-mocked from the OpenAPI contract** (single layer, Article XX), with a11y (WCAG 2.2 AA)
+ i18n (en + hi) asserted. Tagged by the story whose surface they implement.

> **Note (002 placeholder to replace)**: `apps/web/src/pages/meetings/create.tsx` currently has a **free-text**
> `templateId` `<input id="m-template">` (line 252) + a hardcoded "No templates are available yet."
> (`meetings.create.templateEmpty`, line 253), and `apps/web/src/pages/meetings/template-select.test.tsx`
> asserts that placeholder behavior. This phase **replaces** the free-text input with a real picker populated
> from `use-templates`, and **updates** `template-select.test.tsx` accordingly (the "no templates available" path
> still holds when the list is empty; the populated path selects a template id).

### Web (`apps/web`)

- [X] T056 [P] [US1] Create `apps/web/src/hooks/use-templates.ts` — a TanStack Query v5 hook over
  `@repo/api-client` that lists the **selectable** templates (`GET /orgs/:orgId/templates?selectable=true`),
  returning `{ id, vertical, name, description, requiredSteps }[]` for the picker; query-keyed by org; no bespoke
  fetch layer (Article XIX) (depends on T053 for the generated client surface).
- [X] T057 [US1] Replace the placeholder `templateId` free-text input in
  `apps/web/src/pages/meetings/create.tsx` with the real **picker**: a labelled `<select>` (or accessible
  combobox) populated from `use-templates` showing each template's **niche i18n label** (`vertical` + `name` via
  `t()`), with the selected `templateId` flowing into the existing create payload (the 002 path at lines 86/106
  is unchanged — only the input control changes); each selectable option + its **required-step badges** use a
  **non-color cue** (icon + text, not color alone) and are **keyboard-navigable** (WCAG 2.2 AA / FR-026); when
  the list is empty, keep the existing "no templates available" note (`meetings.create.templateEmpty`). All
  strings via i18n keys (en + hi) (depends on T056, T046).
- [X] T058 [US1] Update `apps/web/src/pages/meetings/template-select.test.tsx` (RTL + MSW from the OpenAPI
  contract) to cover the **real** picker: MSW returns a selectable-templates list → the picker renders the
  therapy option with its niche label + a non-color required-step badge, selecting it flows `templateId` into the
  `POST …/meetings` body (the existing "passes the optional templateId through" assertion, now via the select);
  the **empty-list** path still shows "No templates are available yet." and omits `templateId` (the existing
  no-template assertion); **a11y** — the picker + badges are keyboard-operable and not color-only; **i18n** — the
  niche labels resolve from keys (depends on T057).
- [X] T059 [P] [US2] Create `apps/web/src/pages/session/required-steps-checklist.tsx` (+ a `use-required-steps`
  hook over `@repo/api-client`) — the host's in-session **required-step checklist**: lists the meeting's steps
  (`GET /session/:meetingId/required-steps`) with each step's status as a **non-color** indicator (icon + label,
  WCAG 2.2 AA), a "mark satisfied" action (`POST …/:stepType/satisfy`) for host/staff, and a clear surfacing of
  the **409 blocked** reason when a gated action is refused; all strings i18n (en + hi). Wire it into the session
  surface alongside the existing recording/chat controls (depends on T033 for the client surface, T046 for the
  step-label keys).
- [X] T060 [P] [US2] Test `apps/web/src/pages/session/required-steps-checklist.test.tsx` (RTL + MSW from the
  contract): the checklist renders PENDING/SATISFIED steps with non-color indicators; a satisfy click flips a
  step to SATISFIED (MSW 200) and re-enables the gated action; a **403 bypass** / **409 blocked** response
  surfaces the localized reason (not a raw error); a11y (keyboard + non-color) + i18n asserted (depends on T059).

### Admin (`apps/admin`)

- [X] T061 [P] [US5] Create `apps/admin/src/hooks/use-templates.ts` — TanStack Query v5 hooks over
  `@repo/api-client` for the catalog CRUD/clone/edit/archive (`GET /orgs/:orgId/templates`, `GET …/:id`, `POST`,
  `POST …/:id/clone`, `PATCH …/:id`, `POST …/:id/archive`) with query invalidation on mutation; no bespoke fetch
  layer (Article XIX) (depends on T053).
- [X] T062 [US5] Create the admin **catalog** page `apps/admin/src/pages/templates/index.tsx` — lists the org's
  templates (vertical, name, status, required-steps badges) with **archive** + **clone** actions; **Owner/Admin**
  see manage actions, **Auditor** sees a **read-only** catalog (the `template:read` non-mutating view); empty +
  loading states; all strings i18n (en + hi); WCAG 2.2 AA (status/required-step indicators not color-only,
  keyboard-navigable) (depends on T061, T047).
- [X] T063 [US5] Create the admin **clone-and-edit editor** `apps/admin/src/pages/templates/editor.tsx` —
  **RHF + Zod mirroring `MeetingTemplateConfigSchema`** (`@repo/shared` — the single shared source, so the form
  validates the same rules as the server): edit name/description + the config slices (admission policy, recording
  default + playback audience + retention + consent-notice key, layout/mode, share mode + pre-grants, chat
  announce + canned/compliance i18n-key entries, file default, reminder offsets, required steps), with **localized
  field-specific validation surfacing** for `TEMPLATE_CONFIG_INVALID` (the server's 422 reason shown inline); a
  **clone** entry produces an editable copy; all strings i18n (en + hi); WCAG 2.2 AA (depends on T061, T047).
- [X] T064 [US5] Test `apps/admin/src/pages/templates/templates.test.tsx` (RTL + MSW from the OpenAPI contract):
  the catalog lists templates + archive/clone actions; the editor **clones + edits** within the schema (MSW 200);
  a **malformed** edit surfaces the localized `TEMPLATE_CONFIG_INVALID` field reason (MSW 422) — not a raw error;
  an **Auditor** sees the read-only catalog with **no** manage actions (the read-only invariant); a **non-Admin**
  manage attempt is not offered / surfaces 403; **tenant isolation** — the catalog only shows the active org's
  templates; a11y + i18n (en + hi) asserted (depends on T062, T063).
- [X] T065 [US5] Register the new admin templates routes in the admin router (`apps/admin/src/` route table,
  alongside the existing `recordings`/`files`/`settings` pages) — `/templates` (catalog) + `/templates/:id`
  (editor) + a clone entry — gated so only `template:read`+ see the catalog and `template:manage` see the manage
  actions; add the nav entry (i18n label) (depends on T062, T063).

**Checkpoint**: Frontend complete — the web picker drives one-action template selection on meeting creation (with
the in-session required-step checklist), and the admin catalog + RHF/Zod editor let an Admin clone-and-edit within
the validated schema; all surfaces consume the generated client, are MSW-tested from the contract, accessible, and
localized en + hi.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: Final verification, documentation, and the full gate run. No new behavior.

- [X] T066 [P] Update the feature docs to reflect the as-built state: tick the Progress Tracking boxes in
  `specs/011-niche-templates/plan.md` (Phase 2 tasks.md created; implementation complete) and confirm
  `specs/011-niche-templates/quickstart.md`'s commands + test matrix match the shipped specs (no doc drift). No
  source change.
- [X] T067 [P] Confirm the four **stub adapters are retained** as documented safe defaults (not deleted) —
  `NoTemplateAdapter` (`apps/api/src/meetings/meeting-template.port.ts`), `HostOnlySharePolicyAdapter`
  (`apps/api/src/media/template-share-policy.port.ts`), `DefaultChatPolicyAdapter`
  (`apps/api/src/chat/template-chat-policy.port.ts`), `DefaultRecordingTemplatePolicyAdapter`
  (`apps/api/src/recording/recording-template-policy.port.ts`) — each still compiles + is unit-covered (the
  no-template path the real adapters now delegate to); update each port file's doc comment from "When 011 lands it
  REPLACES this binding" to "Replaced by feature 011's `TemplateBacked*Adapter`; retained as the documented safe
  default for the no-template path." Verify **no** consuming `*.service.ts` was changed (Article XI — only module
  `useClass` bindings moved).
- [X] T068 Run the full quality gates from the repo root (quickstart §5) and fix any failures:
  `$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"` then `pnpm -r typecheck`,
  `pnpm -r lint`, `pnpm -r build`, and the TEST gate **sequentially** `pnpm -r --workspace-concurrency=1 test`,
  plus `pnpm --filter @repo/api-client generate` (confirm the committed `packages/api-client/src/schema.ts` is in
  sync). An `apps/admin`/`apps/web` UI-test failure under load is **re-run in isolation** (`pnpm --filter
  @repo/admin test`) before being treated as a defect; a DB **connection** failure is an environment issue
  (`Test-NetConnection localhost 5434`; `docker start videomeet-pg`; retry), not a code defect. All gates green
  before the feature reports success (depends on every prior task).

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1, T001)**: no dependencies — can start immediately.
- **Foundational (Phase 2, T002–T014)**: depends on Setup. **BLOCKS all user stories** (the schema, the shared
  config Zod source + audit catalog + RBAC permissions, the error codes, the audit constructors + recorder
  allowlist, the consent seam). Within Phase 2: DB chain T002→T003→T004→T005→T006; shared chain T007/T008→T009→T010;
  API chain T011/T012/T014 [P] then T013 (needs T008). T007 (the config schema) is the **keystone** — the
  resolver, all four adapters, the DTOs, and the admin form depend on it.
- **US1 (Phase 3, T015–T025)**: depends on Foundational. The MVP composition spine — **no other story's
  implementation can be exercised end-to-end before US1's resolver + snapshot exist** (US2 gates the steps US1's
  apply creates; US4's adapters read US1's snapshot; US3 asserts US1's applied keys).
- **US2 (Phase 4, T026–T033)**: depends on Foundational + US1 (the required-step rows + the consent seam). The
  start-recording gate wiring (T032) touches `recording.service.ts`.
- **US4 (Phase 5, T034–T043)**: depends on Foundational + US1 (the snapshot the three adapters read). Independent
  of US2/US3 except that all read the same snapshot.
- **US3 (Phase 6, T044–T047)**: depends on US1 (the applied snapshot) + US4 (the adapters that surface the niche
  keys) + the seed (T020).
- **US5 (Phase 7, T048–T053)**: depends on Foundational + the config schema (T007) + the audit constructors
  (T012). Independent of US2/US3/US4. (US1's snapshot-immutability test T017 can drive `TemplatesAdminService.update`
  directly if US5 lands later — noted in T017.)
- **Cross-cutting (Phase 8, T054–T055)**: depends on the surfaces it spans (US1–US5) existing.
- **Frontend (Phase 9, T056–T065)**: depends on the API client regen (T033/T053) for the consumed operations;
  the picker (T057/T058) replaces the 002 placeholder.
- **Polish (Phase 10, T066–T068)**: depends on all desired work being complete; T068 is the final gate.

### Critical-path order (MVP)

`Setup → Foundational → US1 (apply + snapshot + 002 resolver) → US2 (required-step enforcement) → US4 (the
three adapters + repoints) → US3 (niche UX) → [tenant-isolation + tele-therapy e2e] → US5 (clone/edit) →
frontend → polish.` The **MVP increment** is **US1 + US2 + US4 + US3 + T054 + T055** (the composition proven with
one vertical, fully enforced + resolved + niche-aware + isolated). **US5 + the frontend are the V1 increment.**

### Within each user story

- The story's **test tasks come first** and MUST fail before the implementation tasks make them pass (Article XV).
- DTOs/mappers/seed (`[P]`) → service → controller → module registration/binding repoint → client regen.
- The four **drop-in port tests** (T015 in US1; T034/T035/T036 in US4) are written before their adapters
  (T021; T037/T038/T039) and before the binding repoints (T025; T041/T042/T043).

### Parallel opportunities

- **Setup**: T001 alone.
- **Foundational**: after the DB chain, T007/T008 (shared) and T011/T012/T014 (API) are `[P]` (different files);
  T006/T010 tests `[P]`.
- **US1**: T015/T016/T017 (tests) `[P]`; T018/T019/T020 (DTOs/mappers/seed) `[P]`; then T021→T022→T023→T024→T025
  sequential (shared module + binding).
- **US2**: T026/T027/T028 (tests) `[P]`; T029 `[P]`; then T030→T031→T032.
- **US4**: T034/T035/T036 (tests) `[P]`; T037/T038/T039 (the three adapters, different files) `[P]`; then
  T040→T041/T042/T043 (the three repoints, different modules, `[P]` among themselves).
- **US3**: T044/T045 (tests) `[P]`; T046/T047 (locales, different files) `[P]`.
- **US5**: T048/T049 (tests) `[P]`; T050 `[P]`; then T051→T052.
- **Cross-cutting**: T054/T055 `[P]`.
- **Frontend**: web (T056–T060) and admin (T061–T065) are independent app trees — `[P]` across apps; within each,
  hooks → page → test.
- **Polish**: T066/T067 `[P]`; T068 last.

---

## Parallel Example: User Story 1 (the MVP spine)

```bash
# 1) Write the US1 tests first (they must fail):
Task T015: unit drop-in apps/api/src/meetings/meeting-template.port.spec.ts (resolver: template vs PLAIN_ORG_DEFAULTS)
Task T016: integration apps/api/test/us1-templates-apply.spec.ts (one-action apply + snapshot + template.selected; no-template path)
Task T017: integration apps/api/test/templates-snapshot-immutability.spec.ts (edit → earlier meeting unchanged)

# 2) Then the independent building blocks in parallel:
Task T018: apps/api/src/templates/dto/templates.dto.ts (enums + required-step read DTO)
Task T019: apps/api/src/templates/templates.mappers.ts
Task T020: apps/api/src/templates/templates.seed.ts (tele-therapy, i18n-key config)

# 3) Then the spine sequentially (shared module + the 002 binding repoint):
Task T021 → T022 → T023 → T024 → T025
```

---

## Implementation Strategy

### MVP first (US1 + US2 + US4 + US3 + tenant isolation + tele-therapy e2e)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational) — the schema, the shared config Zod source, the audit
   catalog + RBAC permissions, the error codes, the consent seam.
2. Complete Phase 3 (US1) — the real `MeetingTemplateResolver` + one-action apply + snapshot, replacing 002's
   stub. **STOP and VALIDATE**: a meeting created from the seeded tele-therapy template inherits every default,
   snapshotted; the no-template path still yields plain defaults; the selection is audited; a foreign template is
   not selectable.
3. Complete Phase 4 (US2) — required-step hard enforcement (block/unblock/bypass-refused/idempotent/seam-default).
   **VALIDATE**: recording cannot start before consent; satisfying unblocks + audits; a bypass is refused +
   recorded.
4. Complete Phase 5 (US4) — the three meeting-keyed adapters + the 005/006/008 repoints + the drop-in tests.
   **VALIDATE**: each consuming feature reflects the template's slice via its unchanged interface; the no-template
   path is safe; own invariants hold.
5. Complete Phase 6 (US3) — niche i18n keys + the same-mechanism + i18n-coverage assertions.
6. Complete Phase 8 (T054/T055) — tenant isolation across every surface + the tele-therapy end-to-end +
   schema-extensibility. **MVP deliverable.**

### Incremental delivery (V1)

7. Complete Phase 7 (US5) — clone-and-edit + the admin catalog editor backend.
8. Complete Phase 9 (Frontend) — the web picker (replacing 002's placeholder) + the in-session checklist + the
   admin catalog + RHF/Zod editor.
9. Complete Phase 10 (Polish) — docs, stub-retention confirmation, the full gate run.

Each phase adds value without breaking previous phases; the four binding repoints (T025/T041/T042/T043) each
leave the consuming feature's no-template behavior identical, so the earlier features stay green throughout.

---

## Notes

- `[P]` tasks = different files, no dependency on an incomplete task.
- `[Story]` label maps a task to its user story for traceability; Setup/Foundational/Cross-cutting/Polish carry
  none (except the consolidated frontend tasks, tagged by the surface's story).
- Every acceptance criterion has an explicit test task (Article XV): SC-001→T016; SC-002→T017 (+T034/T035/T036
  snapshot-sourced); SC-003→T026; SC-004→T027; SC-005→T015; SC-006→T034; SC-007→T035; SC-008→T036; SC-009→T049
  (+T010 pure); SC-010→T028; SC-011→T044/T045 (+T058/T060/T064 UI); SC-012→T048; SC-013→T054; SC-014→T055.
- The four template-policy **interfaces are consumed UNCHANGED** — only each consuming module's `useClass`
  binding is repointed (T025/T041/T042/T043), the `FILE_LINK_PORT` precedent; no consuming `*.service.ts` changes
  (Article XI). `meetings.service.ts` already calls `resolve()` (:119) + spreads the result into
  `appliedTemplateConfig` (:206) — verified.
- Verify tests fail before implementing; commit after each task or logical group (the orchestrator owns git — do
  not commit here).
- Stop at any checkpoint to validate a story independently.
- Deferred dependencies (plan): consent (012), attendance (013), certificate/identity engines, reminder delivery
  (016), retention value + legal-hold (014), plan-tier gating (015) are consumed via ports/seams with safe
  defaults — **not built** here; recorded in plan.md. The visual builder + per-practitioner overrides + the other
  three verticals' full content are **V2/V1 content** — designed-for, not shipped tonight.
