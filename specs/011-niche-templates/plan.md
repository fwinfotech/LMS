# Implementation Plan: Niche Workflow Templates

**Branch**: `011-niche-templates` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/011-niche-templates/spec.md`

## Summary

Feature 011 is **VideoMeet's headline differentiator** and a **pure composition
layer** over 001–010 — it builds **no new primitive**. It introduces the
**MeetingTemplate**: an **org-level, vertical-typed, named, validated bundle** of
session defaults + a list of **required steps** that, when selected on meeting
creation, **applies all of those defaults to the new meeting in one action** and
**hard-enforces + audits** the required steps so the safe, compliant setup is the
**default path**, not a checklist a practitioner might get wrong. It ships **one
vertical fully (tele-therapy)** and designs the config schema so 2–3 more verticals
and a V2 visual builder add **no migration churn**.

**This feature OWNS templates** — the single most important architectural
consequence is an explicit **build-order obligation**: it **replaces the four
template-policy stubs** that features 002, 005, 006, and 008 each left behind (built
before templates existed, each documented "when 011 lands it REPLACES this binding
without changing the interface"). Each replacement is a **drop-in** — the interface
is consumed **unchanged**, the consuming feature's model is **not reshaped**, and the
**no-template path still returns the safe default**:

1. **002 `MEETING_TEMPLATE_PORT` (`NoTemplateAdapter` → `MeetingTemplateResolver`).**
   A `templateId` now resolves to **that template's concrete config** (which 002
   already snapshots onto `Meeting.appliedTemplateConfig` / `requiredSteps` at
   creation) instead of `PLAIN_ORG_DEFAULTS` — fulfilling 002's own acceptance
   criterion ("a meeting created from a vertical template inherits that template's
   defaults") that could not be satisfied until now.
2. **005 `TEMPLATE_SHARE_POLICY_PORT` (`HostOnlySharePolicyAdapter` →
   `TemplateBackedSharePolicyAdapter`).** The share default (permission mode +
   pre-grants) is now **the template's**, read from the meeting's snapshot; a host's
   later explicit change still overrides and is recorded (005 unchanged).
3. **006 `TEMPLATE_CHAT_POLICY_PORT` (`DefaultChatPolicyAdapter` →
   `TemplateBackedChatPolicyAdapter`).** The announce default + **niche canned
   messages + compliance prompts** are now **the template's**; consent acceptance
   stays owned by 012 (chat only surfaces + records the prompt).
4. **008 `RECORDING_TEMPLATE_POLICY_PORT` (`DefaultRecordingTemplatePolicyAdapter` →
   `TemplateBackedRecordingPolicyAdapter`).** The record-by-default posture, playback
   audience, retention default, and **niche-aware consent-notice key** are now **the
   template's** — with **no reshape** of the recording/consent/access/retention model
   (relabel = i18n only), and 008's indicator + consent invariants intact even when
   record-by-default is ON.

The three meeting-keyed adapters read the meeting's **`appliedTemplateConfig`
snapshot** (002 writes it from the resolver's structural-superset return), so a later
template edit **cannot** retroactively change a meeting's resolved share/chat/
recording defaults — **snapshot immutability** is preserved (the meeting's compliance
posture is a stable historical fact, C8). The single binding change per consumer is
the established **`FILE_LINK_PORT` repoint** precedent (`ChatModule` already repoints
to the files-owned adapter): import `TemplatesModule`, change `useClass`, leave the
interface + the consumer's code unchanged (Article XI).

**This is a new sibling module (`TemplatesModule`)**, exactly the relationship
`apps/api/src/recording/` (008), `apps/api/src/chat/` (006), and
`apps/api/src/files/` (010) have. It **reuses, does not redefine**, the established
seams: the `AuditRecorder` port (AuditModule — now the live hash-chained 009
backbone); the **public token-in-handler** pattern for the session required-step
surface (the 002 `meeting_host`/`guest_session` token verified in-handler, raw
client, org claim — the 004/006/008/010 split); the `@OrgScoped` +
`TenantPrismaService` + `@RequirePermission` pattern for the admin catalog / clone /
edit; the `AppException` typed error envelope. **New persistence is additive only**:
`MeetingTemplate` (org-scoped, vertical, name, status, one validated JSON `config`,
clone lineage) and `MeetingRequiredStep` (per-meeting required-step satisfaction
state — the gate's source of truth), plus four enums and back-relations on
`Organization`/`Meeting`. **No existing model is rewritten** — the `Meeting` template
fields already exist (002) and are **populated**, not reshaped.

The consent gate (012), attendance (013), certificate/identity engines (external/
later), reminder delivery (016), retention value + legal hold (014), and plan-tier
gating (015) are all consumed via **ports/seams with safe defaults** and recorded
under **Deferred dependencies**. The **self-serve visual template builder** and
**per-practitioner overrides** are **V2 and NOT built** (the config schema is designed
to accommodate them without reshape); **tele-law, education/seminar, and
fitness/coaching** are **designed-for** (the schema supports them) but only
**tele-therapy** ships fully for MVP (the others are V1 content added without schema
change).

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.
Backend ESM (`"type": "module"`, module NodeNext).

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · Prisma 7.8 +
`@prisma/adapter-pg` (the `MeetingTemplate` / `MeetingRequiredStep` models + 4 enums
are additive) · `@nestjs/swagger` → OpenAPI 3.1 (the admin catalog/clone/edit surface
+ the session required-step satisfy/list surface; the apply path rides 002's unchanged
`POST …/meetings`) · `class-validator` / `class-transformer` DTOs (global
`ValidationPipe` whitelist+forbidNonWhitelisted) for the request envelopes + **Zod**
(`MeetingTemplateConfigSchema` in `packages/shared`) for the structured `config` — the
validate-on-write boundary (FR-002). Frontend: React 19 + Vite, react-router v7,
TanStack Query v5 over `@repo/api-client`, **RHF + Zod** for the clone-and-edit editor
(mirroring the shared config schema), react-i18next (en + hi) with per-vertical
namespaces. Pino structured logs + correlation ids; `console.log` not used. **No new
runtime dependency is introduced** — the four port replacements are DI rebindings, the
audit emit reuses the unchanged recorder, and the config validator reuses the existing
Zod dependency.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `MeetingTemplate`,
`MeetingRequiredStep`, and enums `TemplateVertical`, `TemplateStatus`,
`RequiredStepType`, `RequiredStepStatus`. The whole template config is **one validated
JSON column** (`MeetingTemplate.config`) so adding a vertical or a config field is a
code/seed change, **not** a migration (the no-churn decision). No existing model is
rewritten; back-relations are added to `Organization` and `Meeting`, and the
`Meeting.appliedTemplateConfig` / `requiredSteps` fields (already added by 002) are
**populated**. See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres (`DATABASE_URL` →
`postgresql://videomeet:videomeet@localhost:5434/videomeet`); the consent (012),
attendance (013), certificate/identity, reminder (016), retention (014), and
plan-limits (015) seams bound to their **safe-default adapters** (or a test stub
flipping "not satisfied"/"BLOCKED"). **Drop-in contract tests** for each of the four
real adapters (the 006 `chat-file-link-port.spec.ts` shape) prove the template path
returns the template's slice **and** the no-template path returns the safe default
**and** the interface is unchanged. A **snapshot-immutability** test (create → edit
template → assert the earlier meeting's applied config + required steps + the three
adapters' resolved values are unchanged). A **required-step enforcement** suite (block
before satisfaction, unblock after, **bypass refused + recorded**, idempotent
re-satisfy, **seam-default still gates**). A **config-validation** suite (valid + each
malformed case → 422). A **tenant-isolation** suite spanning list/select/apply/clone/
edit/audit. A **tele-therapy end-to-end** test + a schema-extensibility assertion.
Web/admin: Vitest + @testing-library/react, HTTP **MSW-mocked from the OpenAPI
contract** (picker + clone-and-edit editor; a11y + i18n asserted). The TEST gate runs
package suites **sequentially** (`pnpm -r --workspace-concurrency=1 test`); admin/web
UI flakiness under load is **re-run in isolation** before being treated as a defect.

**Target Platform**: Linux server (NestJS API, in-region AWS Mumbai per DPDP) +
modern evergreen browsers (web/admin SPA). Templates, their config, the applied
snapshots, and the template/required-step events reside **in-region** (the
single-region residency baseline — Article IV).

**Project Type**: Web application — NestJS API + two React SPAs in the existing pnpm
monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`, `packages/*`
layout. The API change lives in a **new** `apps/api/src/templates/` module (a sibling,
like `apps/api/src/recording/`, `apps/api/src/chat/`, `apps/api/src/files/`).

**Performance Goals**: Template resolution at meeting creation is a single indexed row
read + Zod validation (sub-request). The three meeting-keyed adapters read one
`Meeting.appliedTemplateConfig` JSON field per call (sub-request; the same read the
consumers already make for the meeting). The required-step gate is an indexed
`MeetingRequiredStep` row read. The catalog/clone/edit are sub-request DB operations.
No live external call is on any path (every external dependency is behind a port with
a safe default).

**Constraints**: **Default-deny / least privilege** — managing templates is
Owner/Admin only (`template:manage`); a required step defaults to **enforced**; an
ambiguous posture in a config is **rejected on write** (an invalid template can never
be selected). **Required steps are hard-blocked** — an unsatisfied step blocks its
dependent action (`409`); a **bypass is refused (`403`) and recorded**; no silent skip
(C3/Article I). **Tenant isolation at the data-access layer** on every template
surface (list/select/apply/clone/edit/audit) — no org can observe or act on another's
templates (Article VII). **Snapshot immutability** — a template edit/archive/delete is
**non-retroactive** (the meeting's posture is a stable historical fact, C8/Article
XIV). **Idempotency** — applying a template at creation, satisfying a required step,
and clone/edit are **safe to retry** (Article XII). **Interface-frozen replacements**
— none of the four ports' signatures change and no consuming model is reshaped
(Article XI). All vertical-specific user-facing strings are **i18n keys** (en + hi,
never literals); the picker + editor meet **WCAG 2.2 AA** (selectable templates +
required-step indicators not by color alone, keyboard-navigable).

**Scale/Scope**: **MVP slice** — the org-level **MeetingTemplate** with a validated
config (US1/FR-001..FR-004); **one-action application** + snapshot via 002's unchanged
path (US1/FR-005..FR-008); the **four real port replacements** (US4/FR-009..FR-013);
**required-step hard enforcement + audit** incl. the seam-default path and idempotency
(US2/FR-014..FR-019); **niche-aware UX** via i18n + config (US3/FR-020..FR-022);
**tenant isolation + attribution** (FR-025); the **tele-therapy** template seeded and
exercised end-to-end (SC-014); the picker (web + admin). **V1 slice** —
**clone-and-edit** an org template with validation + non-Admin denial +
snapshot-unaffected (US5/FR-023/FR-024); the admin catalog editor; **designed-for**
tele-law / education / fitness verticals added as **content** (no schema change).
**Out of scope (documented, unimplemented)**: the **self-serve visual template
builder** (V2 — schema designed to accommodate, no reshape); **per-practitioner
overrides** (V2 — model designed not to preclude); the **other three vertical
templates as fully-shipped MVP content** (V1 content); the engines behind seams —
consent capture/gate (012), attendance tracking (013), certificate generation +
identity-check verification (external/later), reminder delivery (016), retention value
+ legal-hold administration (014), plan-tier gating (015), and the audit hash chain /
append-only / verification / evidence-pack machinery (009 — this feature *emits*
through it). All consumed via ports/the existing interface with safe defaults (see
**Deferred dependencies**).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design (below). Result:
**PASS** — no NEW exceptions required. The only standing exception was the
audit-store-via-port reuse recorded for Article XIV in feature 001's plan — already
**discharged** by feature 009 (the hash-chained backbone is live): this feature emits
through the already-hardened recorder, so even the inherited seam no longer applies.
Complexity Tracking is empty.*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | A template makes the **safe** configuration the **default path** — waiting room on, consent required before recording, files private, required steps enforced — so the compliant setup is the default, not a checklist. An insecure deviation (a host's later in-session change) is a **deliberate, recorded** act, never a silent default; a **required step cannot be skipped** (a bypass is refused + recorded — FR-016). An ambiguous/contradictory config is **rejected on write** (default-closed — FR-002). |
| **II — Niche-aware UX** | PASS | The whole point of the feature: a selected template **changes labels, defaults, and prompts** to the vertical (telehealth consent notice, therapy canned messages + "confirm consent" prompt, therapy-labelled required steps) via **i18n + the template config** — core workflows are **never generic-only**. The **mechanism is identical across verticals** (one code path; the delta is data + i18n keys), so the requirement is testable and there is no per-vertical fork (FR-020..FR-022). |
| **III — Low-friction joining** | PASS | No new join friction. Selecting a template configures the **host's** setup; a participant/client still joins from a link. Any added friction (a consent step before recording) is a **compliance** requirement the template makes explicit, exactly as Article III permits. |
| **IV — Compliance posture first (DPDP)** | PASS | Consent/retention/audit are **bundled into the template**, not bolted on per session: the template carries the required-consent posture (012 seam), the recording retention default (014 seam), and every selection + required-step event is audited (009). Templates, configs, snapshots, and events reside **in-region**. Data minimization: the audit payload records *which template / which step / by whom / when* — never config bodies or private content (data-model.md §5). |
| **V — Workflow over bloat** | PASS | A template **measurably helps** a specialist deliver a session (one-action setup) and **prove compliance** (enforced + audited required steps; a stable snapshotted posture). It **composes** existing capabilities rather than adding a primitive (the explicit design). The visual builder + per-practitioner overrides + the other three verticals' full content are **not built** to keep the slice focused on proving the composition with one vertical (the tasks note). |
| **VI — Least privilege / default-deny** | PASS | **Managing** templates is Owner/Admin only (`template:manage`); **selecting** follows meeting-creation rights; **reading** is Owner/Admin/Auditor (`template:read`, non-mutating — the Auditor read-only invariant preserved, NOT in `MUTATING_PERMISSIONS`). A required step **defaults to enforced**; an ambiguous posture resolves to **rejected** (default-closed). A non-Admin clone/edit and a step bypass are **denied + recorded** (FR-016/FR-023). |
| **VII — Multi-tenant isolation** | PASS | `MeetingTemplate` + `MeetingRequiredStep` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the admin surfaces auto-scope at the data-access layer; the resolver + the three meeting-keyed adapters scope by the meeting's own org; a `templateId` of another org resolves as **not selectable** (**404**, indistinguishable from nonexistent). No org can list, select, apply, clone, edit, or audit another's templates on **any** surface (FR-025/SC-013). |
| **VIII — Privacy & consent first-class** | PASS (seam) | The template **declares** the required-consent posture and **enforces** that the consent step is not skipped (gate + record); **012 owns** consent capture/versioning/gating, consumed via the existing `ConsentGatePort` (recording 008 ALLOWED-after-notice; files 010 ALLOWED) with a safe default. This feature **authors no consent records** — it composes the consent step and records its satisfaction. When 012 lands, the gate supplies the real verdict without reshaping this feature (FR-019). Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS (seam) | A template **names** a recording retention default (`recording.retentionDefaultDays`), honored by 008's retention seam / **014**'s value with a safe default; it **never force-deletes** earlier than retention/hold permits. Defaults favor the shortest defensible retention. The actual per-data-class value + legal-hold administration are owned by 014 (deferred). |
| **X — Server-authoritative scheduling** | PASS (seam) | A template **prescribes** the reminder flow (`reminderOffsetsMinutes`); **002** schedules it server-authoritatively (the resolver already wires it) and **016** delivers it. This feature owns no scheduling tick. Required-step satisfaction is server-decided + idempotent (Article XII). |
| **XI — Contract-first API** | PASS | The new admin + required-step endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated + committed; frontends consume the generated client only. **The four ports' interfaces are consumed UNCHANGED** — only each consuming module's `useClass` binding is repointed (the `FILE_LINK_PORT` precedent). **The `AuditPort` recording contract is unchanged** — `TEMPLATE_ACTIONS` is added to the shared catalog + the recorder allowlist, not to the interface. **002's `POST …/meetings` DTO is unchanged** — it already carries `templateId`. |
| **XII — Idempotency & safe retries** | PASS | Applying a template at creation is part of 002's idempotent create. **Required-step satisfaction is idempotent** (`@@unique([meetingId, stepType])` — a re-submit is a no-op, no double-record, the gate stays open — FR-018). **Re-seeding** a template is an idempotent upsert (`@@unique([organizationId, vertical, name])`); re-archiving is a no-op. An **invalid state transition** (a gated action before its step is satisfied) is rejected **explicitly** with `409 REQUIRED_STEP_NOT_SATISFIED`, never silently coerced. |
| **XIII — Observability** | PASS | Every template/required-step request carries the `x-correlation-id` (existing middleware), stamped on the emitted audit event and the `MeetingRequiredStep` row; logs are structured Pino with PII/secret redaction; `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS | Selecting a template (`template.selected`), every template-lifecycle change (`created`/`cloned`/`updated`/`archived`), and **every required-step satisfaction + blocked bypass** (`required_step_satisfied`/`required_step_blocked`) are emitted through the **unchanged** `AuditPort`/`AuditRecorder` (the live hash-chained 009 backbone) under a new `TEMPLATE_ACTIONS` catalog added to `KNOWN_ACTIONS`. Each lands **hash-chained**; the payload carries facts/ids/labels only — never config bodies or private content. The immutable historical fact is the **snapshot** (`Meeting.appliedTemplateConfig`/`requiredSteps`), never re-written after creation (C8). |
| **XV — Tests are mandatory** | PASS | Templates are a compliance-critical path. Negative + critical tests: required-step **block before satisfaction**, **unblock after**, **bypass refused + recorded**, **idempotent re-satisfy**, **seam-default still gates**; config-validation **rejects** each malformed case; the four **drop-in** replacements (template vs no-template, interface unchanged, host-override/indicator invariants); **snapshot immutability** (edit does not rewrite history); **tenant isolation** across every surface (select-foreign → 404); **clone/edit** with malformed-rejection + non-Admin-denial; the **tele-therapy end-to-end** + schema-extensibility. Listed in [quickstart.md](./quickstart.md). |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name niche_templates`). **Ordering constraint**: `MeetingTemplate`/`MeetingRequiredStep` have FKs to `Organization` (001) + `Meeting` (002) and use `AuditActorType` (001), so the migration prefix MUST sort **after** the latest existing `20260612040000_files` (file it `20260612050000_niche_templates` or later — verify with a fresh-DB `migrate deploy`). No append-only trigger is needed for these tables (templates are mutable by design; the audit events are append-only via 009); the immutable fact is 002's snapshot field, enforced as a service invariant + the snapshot-immutability test. |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for the request envelopes; **Zod `MeetingTemplateConfigSchema`** for the structured `config` on every write (the validate-on-write boundary) **and** defensively at each adapter's snapshot read; `@ApiProperty({ type })` explicit (tsx/esbuild emit no decorator metadata — repo gotcha). The resolver returns a structural superset of the frozen `ResolvedTemplateConfig` (no `any` cast beyond 002's existing `as unknown as Prisma.InputJsonValue` snapshot write, which is unchanged). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r build` + sequential `pnpm -r --workspace-concurrency=1 test` + `@repo/api-client generate` all green before merge. `$env:DATABASE_URL` points at the dev DB for DB-hitting tests. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for the catalog/picker/clone/edit + the required-step satisfy/list; no bespoke fetch layer. The apply path uses the existing generated `POST …/meetings` client (002). |
| **XX — Frontend testing & contract-driven mocks** | PASS | The picker (web + admin meeting creation) and the admin clone-and-edit editor have Vitest + RTL tests; HTTP is MSW-mocked from the OpenAPI contract (single layer); frontend work can start against MSW before endpoints are wired. The picker's accessibility (selectable templates + required-step badges **not by color alone**, keyboard-navigable) and i18n (en+hi) are asserted, as is the editor's validation surfacing + auditor read-only. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — the template picker is
keyboard-operable; selectable templates + required-step indicators use a **non-color
cue** (icon + text) and are announced to assistive tech; the clone-and-edit editor
meets AA (FR-026). i18n — all vertical-specific strings (template names/descriptions
in the picker, niche consent notices, canned messages, compliance prompts,
required-step labels) are en+hi keys (FR-022). Default-deny — managing templates is
Owner/Admin only; an ambiguous/contradictory config is rejected; a required step
defaults to enforced; every refusal is audited.

**No Complexity Tracking entries** — the design introduces no NEW constitution
deviation. The four ports + the `AuditPort` are consumed **unchanged** (bindings
repointed + catalog widened); persistence is **additive**; every external dependency
is behind a port with a safe default; the audit store is the already-hardened 009
backbone (the 001 exception is discharged).

## Deferred dependencies (build-order seams)

This feature is number 011; capabilities owned by **higher-numbered** or external
features are consumed via ports/seams with safe defaults and recorded here. The strict
numeric build order (001→019) is respected — nothing a later feature owns is built
here. Where this feature **owns** a capability earlier features stubbed, the stub is
**replaced** (below, each with a test proving the flow).

**Consumed seams — depend on a port / the existing interface; safe default; no live build tonight:**

| Seam | Owner | This feature's safe default now | Hardened when owner lands |
|---|---|---|---|
| **Consent capture / gate** via `ConsentGatePort` (recording 008, files 010) | **012** | The existing bindings return ALLOWED-after-notice (008) / ALLOWED (010). This feature **declares** the consent required step + **enforces** it (gate + record); a `CONSENT` step is SATISFIED when the gate returns ALLOWED after surfacing the template's niche consent notice. No consent records authored here. | 012 supplies real per-participant versioned consent; the gate's real verdict flows into the required-step state without reshaping this feature. |
| **Attendance / participation tracking** | **013** | An `ATTENDANCE` required step is **gated + recorded** via the safe default (`satisfactionSource: 'RECORDED'`). No attendance capture/analytics built here. | 013 supplies real tracking; the step's real satisfaction verdict flows in without reshape. |
| **Certificate generation + identity-check verification engines** | external/later | A `CERTIFICATE` / `IDENTITY_CHECK` required step is **enforced + recorded** via the safe default. The *enforcement that the step happened* is owned here; the *generation/verification engine* is not. | The engine binds behind the same seam; the step's real verdict flows in without reshape. |
| **Reminder delivery** | **016** | The template **prescribes** `reminderOffsetsMinutes`; **002** schedules (the resolver wires it) and **016** delivers. This feature sets the default; sends nothing. | 016 delivers; unchanged here. |
| **Retention value + legal hold** | **014** | The template **names** `recording.retentionDefaultDays`; 008's retention seam / a safe default honor it; this feature never force-deletes earlier than retention/hold permits. | 014 supplies the per-data-class value + the legal-hold admin; consumed through the existing seam. |
| **Plan-tier gating of templates** (count / available verticals) | **015** | A plan-limits seam with a safe default (all seeded templates available); no quota management built. | 015 supplies the per-plan ceiling; consumed through the seam. |
| **Audit hash chain / append-only / verification / evidence-pack** | **009 (already built)** | This feature **emits** `template.*` through the unchanged `AuditRecorder` (the live hash-chained store); it does not own the chain/trigger/verify/pack machinery. | Already live — `template.*` events are hash-chained the moment they emit. |
| **File-permission default application** | **010 (no template seam exists)** | The template carries `filePermissionDefault` in the config; 010 has **no** `FILE_TEMPLATE_POLICY_PORT` to repoint, and files are **already default-deny/private** by construction, so the therapy "private files" outcome holds without new wiring. | If 010 later adds a template-driven default-grant seam, this feature repoints it from the snapshot (the config field already exists — no churn). |

**Owned capabilities this feature provides (replaces earlier-feature stubs, each with a test proving the flow):**

- **002 `MEETING_TEMPLATE_PORT` (`NoTemplateAdapter` → `MeetingTemplateResolver`).** A
  `templateId` resolves to the template's concrete config (002 snapshots it); the
  interface + 002's model are unchanged; the no-template path returns
  `PLAIN_ORG_DEFAULTS` (proven: `meeting-template.port.spec.ts` drop-in,
  `us1-templates-apply`, SC-005).
- **005 `TEMPLATE_SHARE_POLICY_PORT` (`HostOnlySharePolicyAdapter` →
  `TemplateBackedSharePolicyAdapter`).** The share default is the template's (mode +
  pre-grants), read from the snapshot; host override still wins (proven:
  `template-share-policy.port.spec.ts` drop-in, SC-006).
- **006 `TEMPLATE_CHAT_POLICY_PORT` (`DefaultChatPolicyAdapter` →
  `TemplateBackedChatPolicyAdapter`).** The announce default + canned/compliance sets
  are the template's; consent acceptance still 012's (proven:
  `template-chat-policy.port.spec.ts` drop-in, SC-007).
- **008 `RECORDING_TEMPLATE_POLICY_PORT` (`DefaultRecordingTemplatePolicyAdapter` →
  `TemplateBackedRecordingPolicyAdapter`).** The record-by-default / playback audience
  / retention default / niche consent-notice key are the template's, no model reshape,
  indicator+consent intact (proven: `recording-template-policy.port.spec.ts` drop-in,
  SC-008).
- **011 owns templates, the per-meeting required-step enforcement + audit, and the
  validated config schema** — the composition primitives earlier features stubbed for.
  The hash chain that protects the template/required-step events is 009's; this feature
  provides the events the chain protects.

The migration `20260612050000_niche_templates` sorts after `20260612040000_files`.

## Project Structure

### Documentation (this feature)

```text
specs/011-niche-templates/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (every clarify-focus item + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: MeetingTemplate, MeetingRequiredStep, enums, relations, indexes, scoping, the config Zod shape, audit catalog, state machines
├── quickstart.md        # Phase 1 — how to exercise + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + port-adapter contracts
│   ├── README.md
│   ├── templates-admin.md     # catalog list/get/create/clone/edit/archive (/orgs/:orgId/templates) — @OrgScoped + template:read|template:manage
│   ├── templates-select.md    # the picker list + one-action apply via the unchanged 002 POST …/meetings
│   ├── required-steps.md       # the required-step gate + satisfy/list (/session/:meetingId/required-steps) + blocked-bypass
│   ├── port-adapters.md        # the four real port adapters (drop-in for 002/005/006/008) — interface unchanged
│   └── errors.md               # typed error codes incl. 403/404/409/422 semantics
├── checklists/
│   └── requirements.md  # (existing) spec quality checklist
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── templates/                                # NEW module — a sibling of recording/, chat/, files/
│   ├── templates.module.ts                   # NEW — imports AuthModule, RbacModule, AuditModule; registers the admin + session controllers + services + the selection service + the seed + the consent-gate seam binding (TEMPLATE_CONSENT_GATE_PORT) + the FOUR real adapters; EXPORTS the four adapters so the consuming modules repoint to them
│   ├── templates-admin.controller.ts         # NEW — @OrgScoped staff: catalog list/get/create/clone/edit/archive (/orgs/:orgId/templates*)
│   ├── templates-admin.service.ts            # NEW — catalog CRUD/clone/edit (TenantPrismaService), Zod validate-on-write, audit (template.created/cloned/updated/archived)
│   ├── templates-select.controller.ts        # NEW (OPTIONAL — may fold into templates-admin.controller.ts as one conditional-auth route) — the picker list GET /orgs/:orgId/templates?selectable=true (meeting:create); ACTIVE-only summaries
│   ├── required-steps.controller.ts          # NEW — PUBLIC token-verified: satisfy a step + list states (/session/:meetingId/required-steps*)
│   ├── required-steps.service.ts             # NEW — the gate read + idempotent satisfy (composes the consent gate seam) + blocked-bypass refusal; audit (required_step_satisfied/blocked)
│   ├── consent-gate.port.ts                  # NEW — the 012-seam TemplateConsentGatePort + TEMPLATE_CONSENT_GATE_PORT symbol + safe-default AllowAfterNoticeTemplateConsentGateAdapter (012 replaces the binding, interface unchanged)
│   ├── meeting-template.resolver.ts          # NEW — the REAL MeetingTemplatePort (replaces 002's NoTemplateAdapter): resolve(orgId, templateId) → structural-superset ResolvedTemplateConfig
│   ├── templates-selection.service.ts        # NEW — the post-create hook the resolver triggers: idempotently creates MeetingRequiredStep rows + emits template.selected (keeps meetings.service.ts unchanged)
│   ├── template-backed-share-policy.adapter.ts     # NEW — the REAL TemplateSharePolicyPort (replaces 005's HostOnlySharePolicyAdapter): reads Meeting.appliedTemplateConfig.share; safe default if absent
│   ├── template-backed-chat-policy.adapter.ts      # NEW — the REAL TemplateChatPolicyPort (replaces 006's DefaultChatPolicyAdapter): reads .chat (i18n-key canned/compliance); safe default if absent
│   ├── template-backed-recording-policy.adapter.ts # NEW — the REAL RecordingTemplatePolicyPort (replaces 008's DefaultRecordingTemplatePolicyAdapter): reads .recording (niche consentNoticeKey etc.); safe default if absent
│   ├── templates.seed.ts                      # NEW — idempotent ensureSeeded(orgId): the tele-therapy template (i18n-key config) (R7)
│   ├── templates.mappers.ts                   # NEW — the single DTO projection point for template / catalog-summary / required-step views
│   └── dto/
│       └── templates.dto.ts                   # NEW — create/clone/edit/list, satisfy, required-step DTOs (+ wire enums); config validated by the shared Zod schema
├── meetings/
│   └── meetings.module.ts                     # EDIT (binding repoint only) — rebind MEETING_TEMPLATE_PORT from NoTemplateAdapter to the templates-owned MeetingTemplateResolver (import TemplatesModule); meetings.service.ts UNCHANGED (already calls resolve() + snapshots)
├── media/
│   └── media.module.ts                        # EDIT (binding repoint only) — rebind TEMPLATE_SHARE_POLICY_PORT to TemplateBackedSharePolicyAdapter; screen-share.service.ts UNCHANGED
├── chat/
│   └── chat.module.ts                         # EDIT (binding repoint only) — rebind TEMPLATE_CHAT_POLICY_PORT to TemplateBackedChatPolicyAdapter; chat services UNCHANGED
├── recording/
│   └── recording.module.ts                    # EDIT (binding repoint only) — rebind RECORDING_TEMPLATE_POLICY_PORT to TemplateBackedRecordingPolicyAdapter; recording.service.ts UNCHANGED
├── audit/
│   ├── template-events.ts                     # NEW — typed template audit-event constructors (mirror recording-events.ts / file-events.ts)
│   └── audit-recorder.service.ts              # EDIT — widen KNOWN_ACTIONS with TEMPLATE_ACTIONS
├── common/error-codes.ts                      # EDIT — add TEMPLATE_CONFIG_INVALID (422), TEMPLATE_NOT_FOUND (404), REQUIRED_STEP_NOT_SATISFIED (409), REQUIRED_STEP_BYPASS_DENIED (403)
└── app.module.ts                              # EDIT — register TemplatesModule

apps/api/test/                                 # NEW black-box specs (see quickstart.md for the matrix)
├── us1-templates-apply.spec.ts                    ├── templates-config-validation.spec.ts
├── templates-snapshot-immutability.spec.ts        ├── templates-seam-default-enforce.spec.ts
├── us2-required-steps-enforce.spec.ts             ├── us3-templates-niche-ux.spec.ts
├── templates-required-step-audit.spec.ts          ├── us5-templates-clone-edit.spec.ts
├── templates-tenant-isolation.spec.ts             ├── templates-i18n-coverage.spec.ts
├── us1-tele-therapy-e2e.spec.ts
└── (unit drop-ins, co-located in src/)
    ├── src/meetings/meeting-template.port.spec.ts          # 002 resolver drop-in (template vs PLAIN_ORG_DEFAULTS)
    ├── src/media/template-share-policy.port.spec.ts        # 005 drop-in
    ├── src/chat/template-chat-policy.port.spec.ts          # 006 drop-in
    └── src/recording/recording-template-policy.port.spec.ts # 008 drop-in

packages/database/prisma/
└── schema.prisma                              # EXTEND — additive: MeetingTemplate, MeetingRequiredStep + 4 enums; back-relations on Organization/Meeting (Meeting template fields already exist)
packages/database/prisma/migrations/
└── 20260612050000_niche_templates/migration.sql   # NEW — additive migration (sorts AFTER 20260612040000_files)

packages/database/src/
├── tenant.ts                                  # EXTEND — add MeetingTemplate, MeetingRequiredStep to TENANT_OWNED_MODELS
└── index.ts                                   # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                                   # EXTEND — add TEMPLATE_ACTIONS catalog + TemplateAction union member (the unchanged AuditPort interface)
├── templates.ts                               # NEW — MeetingTemplateConfigSchema (Zod) + the config TS types (the single source the resolver/adapters/DTOs/RHF form share)
├── rbac.ts                                    # EXTEND — add 'template:read' (Owner/Admin/Auditor, non-mutating) + 'template:manage' (Owner/Admin, mutating)
└── index.ts                                   # EXTEND — re-export TEMPLATE_ACTIONS/TemplateAction + the templates schema/types (+ the new permissions ride PERMISSIONS)

packages/api-client/src/schema.ts             # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/meetings/
│   ├── create.tsx                             # EDIT — replace the 002 placeholder free-text templateId input (line ~252) with the real picker: selectable templates (niche i18n labels, non-color required-step cue, keyboard-navigable); the existing create payload/path is unchanged
│   └── template-select.test.tsx              # EDIT — the existing 002 test, updated for the real picker: populated list selects templateId into POST …/meetings; the empty-list path still shows "no templates available"; a11y + i18n
├── pages/session/
│   ├── required-steps-checklist.tsx          # NEW — the host's in-session required-step checklist: list states + mark-satisfied + surface the 409/403 blocked reason (non-color indicators, keyboard-navigable)
│   └── required-steps-checklist.test.tsx     # NEW — RTL + MSW: PENDING/SATISFIED render, satisfy → SATISFIED, 403/409 surfaced, a11y + i18n
├── hooks/
│   ├── use-templates.ts                       # NEW — TanStack Query: the selectable template list
│   └── use-required-steps.ts                  # NEW — TanStack Query: the meeting's required-step states + satisfy mutation
└── locales/{en,hi}.ts                         # EXTEND — templates.* + therapy niche keys (consent notice, canned messages, compliance prompts, required-step labels)

apps/admin/src/
├── pages/templates/                           # NEW — catalog + clone-and-edit editor (Admin/Owner; auditor read-only)
│   ├── index.tsx                              # NEW — catalog list + archive
│   ├── editor.tsx                             # NEW — RHF + Zod (mirrors MeetingTemplateConfigSchema): create/clone/edit with localized validation surfacing
│   └── templates.test.tsx                    # NEW — RTL + MSW: catalog, clone+edit, malformed-rejection, non-Admin/auditor read-only, tenant isolation
├── hooks/
│   └── use-templates.ts                       # NEW — TanStack Query: catalog CRUD/clone/edit
└── locales/{en,hi}.ts                         # EXTEND — admin templates.* keys
```

**Structure Decision**: Web application in the existing pnpm monorepo. Templates is a
**new `apps/api/src/templates/` module**, a **sibling** of the 008 `RecordingModule`,
the 006 `ChatModule`, and the 010 `FilesModule`. It imports
`AuthModule`/`RbacModule`/`AuditModule` for the recorder port, the `TokenService`, and
the `@OrgScoped` + `TenantPrismaService` admin surface, and **exports the four real
adapters** so the four consuming modules (`MeetingsModule`, `MediaModule`,
`ChatModule`, `RecordingModule`) each **import `TemplatesModule` and repoint** their
template-port `useClass` from the safe-default adapter to the templates-owned one — the
exact `FILE_LINK_PORT` precedent (binding changes; the interface + the consumer's
service code are unchanged). The two-tier control surface mirrors the prior features:
the admin catalog/clone/edit is `@OrgScoped` + `@RequirePermission`, and the session
required-step satisfy/list is `@Public()` with the 002 token verified in-handler. The
apply path **reuses 002's unchanged `POST …/meetings`** (its DTO already carries
`templateId` and its service already calls `resolve()` + snapshots). The frontend adds
a picker to `apps/web` meeting creation and a new `apps/admin/src/pages/templates/`
catalog + RHF/Zod editor alongside the existing `recordings`/`files`/`settings` pages.
The shared config schema lives in `packages/shared/src/templates.ts` so the API DTO
validation, the resolver/adapters, and the admin RHF form all consume **one** Zod
source.

> **Watch for circular imports**: `MeetingsModule`/`MediaModule`/`ChatModule`/
> `RecordingModule` importing `TemplatesModule` while `TemplatesModule` imports
> `AuditModule` (Global) is acyclic. `TemplatesModule` does **not** import the four
> consumers (it only exports adapters they consume), so no cycle is introduced. The
> three meeting-keyed adapters read `Meeting.appliedTemplateConfig` via the **raw
> `PrismaClient`** (the 004/006/008 split — no `MeetingsModule` import needed),
> matching how `RecordingStateReader` reads with only the global PRISMA to avoid a
> `MediaModule↔RecordingModule` cycle.

## Phase 0 — Outline & Research

See [research.md](./research.md). It resolves every `/speckit.clarify` focus item (C1
which single template ships — tele-therapy; C2 org-level vs per-practitioner —
org-level, overrides V2; C3 bypass — hard-block + audit; C4 vertical UX delta —
labels/defaults/prompts via i18n + config) and the feature-specific standing-decision
questions (C5 this feature owns templates + replaces the four 002/005/006/008 stubs;
C6 consent/attendance/certificate/identity are consumed seams with safe defaults; C7
authorization — select follows meeting-creation rights, manage is Admin/Owner; C8
edits are non-retroactive — snapshot semantics) plus the integration patterns (R1 the
new sibling module; R2 the snapshot is the source the three meeting-keyed adapters
read; R3 one validated JSON config = no migration churn; R4 the per-meeting
required-step state row; R5 the `TEMPLATE_ACTIONS` catalog + typed constructors; R6
tenant isolation; R7 per-org idempotent seed; R8 file default is config-only; R9
reminder/retention/plan-tier seams; R10 the frontend picker + RHF/Zod editor + i18n;
R11 the typed error codes; R12 the test strategy). Each entry is Decision / Rationale
/ Alternatives considered. **No `NEEDS CLARIFICATION` remain.**

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `MeetingTemplate` (org-scoped, `vertical`, `name`, `status`
  ACTIVE→ARCHIVED, one validated JSON `config`, clone lineage, attribution),
  `MeetingRequiredStep` (per-meeting PENDING→SATISFIED|BLOCKED satisfaction state — the
  gate's source of truth, idempotent via `@@unique([meetingId, stepType])`), enums
  `TemplateVertical`/`TemplateStatus`/`RequiredStepType`/`RequiredStepStatus`, the
  additive `Organization`/`Meeting` back-relations (no `Meeting` field reshape), the
  `MeetingTemplateConfigSchema` shape (the value object + the resolver's structural
  superset), the `TEMPLATE_ACTIONS` audit catalog, the `TENANT_OWNED_MODELS`
  additions, and the two state machines.
- **contracts/** — the admin catalog/clone/edit surface, the picker + one-action apply
  (via 002's unchanged endpoint), the required-step gate/satisfy/list, the four real
  port-adapter contracts (the drop-in for 002/005/006/008), and the typed error codes
  incl. **403** (non-Admin manage / required-step bypass), **404** (not-found /
  cross-tenant / archived), **409** (required step not satisfied — invalid
  transition), **422** (malformed config) semantics.
- **quickstart.md** — env/migration/contract-regen/gate commands + the seed + the full
  local exercise + the test matrix (the negative/critical paths — required-step
  block/unblock/bypass-refused/idempotent/seam-default, config-validation rejection,
  the four drop-ins, snapshot immutability, tenant isolation, clone/edit, the
  tele-therapy end-to-end + schema-extensibility).
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at
  this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's tasks
note — **MVP: config schema + apply-on-create + enforce required steps + seed ONE
vertical; don't build all four, prove the composition with one, then templatize** —
the ordering is: shared extensions (`MeetingTemplateConfigSchema` in
`packages/shared/src/templates.ts`, `TEMPLATE_ACTIONS`, `template:read`/
`template:manage`, the error codes) → the additive Prisma migration
(`MeetingTemplate`/`MeetingRequiredStep` + 4 enums + back-relations) +
`TENANT_OWNED_MODELS` + client regen → the typed `template-events.ts` + widen
`KNOWN_ACTIONS` → the **`MeetingTemplateResolver`** (the real 002 port) + the seed +
required-step row creation + `template.selected` (**MVP, critical-path, with the
no-template-path + snapshot assertions**) → the **required-step gate + idempotent
satisfy + blocked-bypass** composing the consent seam (**MVP, critical-path, with
block/unblock/bypass-refused/idempotent/seam-default negatives**) → the three
meeting-keyed adapters (`TemplateBackedShare/Chat/RecordingPolicyAdapter`) reading the
snapshot + the **four binding repoints** (`MeetingsModule`/`MediaModule`/`ChatModule`/
`RecordingModule`) + the **four drop-in contract tests** (**MVP, critical-path,
SC-005..SC-008, with no-template-path + host-override + indicator/consent invariants**)
→ the admin catalog list/get/create/clone/edit/archive + Zod validate-on-write + audit
(**V1, with malformed-rejection + non-Admin-denial + snapshot-unaffected**) → the
**tele-therapy end-to-end** + schema-extensibility assertion (**MVP, SC-014**) → the
**tenant-isolation** suite across every surface (**MVP, critical-path**) → frontend:
the web picker + `use-templates`, the admin catalog + RHF/Zod editor + i18n (en+hi) +
a11y, MSW from contract → contract regen + gates. **Mark the required-step enforcement
(block/bypass), the four drop-in replacements, config validation, snapshot
immutability, and tenant isolation as critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved; no NEEDS CLARIFICATION remain)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design (no new exceptions; the 001 Article XIV audit-store exception is discharged by 009); re-checked post-design below
- [x] Phase 2 — tasks.md (created by /speckit-tasks)
- [x] Implementation — backend (TemplatesModule + the four real adapters + required-step enforcement), web (picker), admin (catalog + clone-and-edit editor); the four port bindings repointed (002/005/006/008 — `MeetingsModule`/`MediaModule`/`ChatModule`/`RecordingModule`); `TemplatesModule` registered in `app.module.ts`; tele-therapy seeded on org creation; contract regenerated; gates green

**Post-Design Constitution Re-Check: PASS.** The design introduces no new violation:
templates is a **new sibling module** (no fork of an existing one — Articles V/VII);
the **four ports + the `AuditPort` are consumed UNCHANGED** — only bindings are
repointed and the audit catalog is widened (Article XI); persistence is **additive**
(Article XVI), with no append-only table needed (the immutable fact is 002's snapshot,
enforced as a service invariant + the snapshot-immutability test; the audit events are
append-only via 009); managing templates is **Owner/Admin only**, a required step is
**enforced by default**, and an ambiguous/contradictory config is **rejected**
(Articles I/VI); every template surface is **tenant-scoped** at the data-access layer
(Article VII); consent/attendance/certificate/identity/retention/reminders/plan-tier
are **consumed seams with safe defaults** (Articles VIII/IX/X — enforcement of the
*step* never depends on the backend being live); every selection + required-step event
is **hash-chained** through the live 009 backbone (Article XIV); tests cover every SC
including the negative enforcement/validation/isolation/drop-in paths (Article XV). No
`any`, all boundaries validated (Article XVII). Complexity Tracking remains empty.

## Complexity Tracking

> No Constitution violations — this section is intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| (none) | — | — |
