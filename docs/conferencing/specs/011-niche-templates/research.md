# Research — Niche Workflow Templates (011)

**Feature**: 011-niche-templates · **Date**: 2026-06-12 · **Stack**: see
`spec-kit-prompts.md §1`. Each item is **Decision / Rationale / Alternatives
considered**. Items C1–C8 map to the spec's Clarifications (all resolved
autonomously per overnight mode); items R1–R12 are the integration/technology
patterns the plan depends on. There are **no remaining `NEEDS CLARIFICATION`
markers** in the Technical Context.

---

## Clarify-focus resolutions

### C1 — Which single template ships fully for MVP

**Decision**: **Tele-therapy** ships end-to-end for MVP: waiting room by default;
**intake** required step; **consent** required before recording; private
file/session-notes defaults; follow-up reminder; no-show via the attendance (013)
seam; private patient archive via the file model. The config schema is **designed
to admit 2–3 more verticals** (tele-law, education/seminar, fitness/coaching) for
V1 and a **V2 visual builder**, with **no migration churn** — verticals are
seeded rows, not schema.

**Rationale**: Standing decision ("MVP vertical template = Tele-therapy") +
feature-specific decision ("Ship ONE vertical FULLY for MVP = Tele-therapy") +
blueprint phasing. Shipping one vertical fully proves the composition (Article V)
while a row-driven, JSON-config schema avoids reshaping later (Article XVI).

**Alternatives considered**: (a) Ship tele-law first — rejected: the standing
decision names tele-therapy and 008's recording/consent seam is already shaped for
the therapy consent-before-recording path. (b) Ship a thin slice of all four —
rejected by the tasks note ("Don't build all four; prove the composition with one,
then templatize") and Article V (focus). (c) Per-vertical columns/tables —
rejected: forces a migration per vertical (violates the no-churn requirement).

### C2 — Template scope: org-level only, or per-practitioner overrides

**Decision**: Templates are **org-level** for MVP/V1. **Per-practitioner overrides
are V2** — the model is designed not to preclude them (a future
`practitionerAccountId` nullable scope + override-merge resolver) but the behavior
is **not built tonight**.

**Rationale**: Feature-specific decision ("Template is org-level; per-practitioner
overrides are V2"). Org-level scope matches the personas (Admin/Owner configure org
defaults; a Host *selects* an available template) and keeps tenant isolation +
authorization simple (Articles VI/VII).

**Alternatives considered**: Per-practitioner overrides now — rejected: out of
scope, adds an override-resolution merge + a second authorization tier with no MVP
demand. The snapshot-at-creation design already makes a future override additive
(the resolver gains a merge step; the snapshot shape is unchanged).

### C3 — Required-step bypass: hard-block vs. warn-and-log

**Decision**: **Hard-block + audit.** An unsatisfied required step **blocks** its
dependent action; a **bypass attempt is refused (`409`) and recorded**; there is
**no silent skip**. A deliberate, role-permitted override (none is offered at
MVP/V1) would itself be an **explicit, recorded** act, never a silent default.

**Rationale**: Feature-specific decision ("required steps are HARD-ENFORCED …+
audited") + blueprint AC ("cannot be silently skipped"); Article I (an insecure
deviation is a deliberate, logged opt-out) + Article XIV. Warn-and-log lets a host
proceed without the step, defeating the compliance guarantee the template exists to
provide.

**Alternatives considered**: Warn-and-log only — rejected (above). A soft toggle
"allow skip with reason" — deferred (would be the explicit, logged override; not an
MVP need and never a silent default).

### C4 — Vertical UX delta: which exact labels/defaults/prompts change

**Decision**: The niche delta is **labels, defaults, and prompts** driven by
**i18n + the template config** — specifically: the template **name/description**
(picker), the **consent-notice key** (telehealth vs. confidentiality), the **chat
canned-message + compliance-prompt sets**, the **required-step labels**, and the
**per-vertical defaults** (admission, recording default + playback audience +
retention, layout/mode, share default + pre-grants, file-permission defaults,
reminder flow). The **underlying surfaces and mechanism are identical across
verticals** (one code path; the delta is data + i18n).

**Rationale**: Blueprint clarify item + Article II realized via i18n + config (no
generic-only core screens, no per-vertical fork). 006's `TemplateChatPolicyPort`
already carries per-vertical canned/compliance sets and 008's
`RecordingTemplatePolicyPort` already carries the niche consent-notice key
("relabel = i18n only") — this feature supplies the real values for those exact
seams.

**Alternatives considered**: Hard-coded per-vertical strings / divergent screens —
rejected (Article II + testability: we assert "the vertical's i18n keys are used
and the same surfaces are exercised"). Free-text labels stored on the template —
rejected: would bypass i18n (Hindi + regional) and accessibility review; the
template carries **i18n keys**, not literals (FR-022).

### C5 — Boundary: this feature OWNS templates and replaces the four stubs

**Decision**: This feature **owns templates** and provides the **real adapters**
that replace the four safe-default bindings, each a **drop-in** (interface
unchanged, consuming model not reshaped, no-template path still returns the safe
default):

| Consuming feature | Port (Symbol) | Current default | Real adapter (011) |
|---|---|---|---|
| 002 meetings | `MEETING_TEMPLATE_PORT` | `NoTemplateAdapter` → `PLAIN_ORG_DEFAULTS` | `MeetingTemplateResolver` → the template's `ResolvedTemplateConfig` (002 snapshots it) |
| 005 share | `TEMPLATE_SHARE_POLICY_PORT` | `HostOnlySharePolicyAdapter` → `HOST_ONLY` | `TemplateBackedSharePolicyAdapter` → the snapshot's share slice |
| 006 chat | `TEMPLATE_CHAT_POLICY_PORT` | `DefaultChatPolicyAdapter` → empty | `TemplateBackedChatPolicyAdapter` → the snapshot's chat slice |
| 008 recording | `RECORDING_TEMPLATE_POLICY_PORT` | `DefaultRecordingTemplatePolicyAdapter` → record OFF + generic notice | `TemplateBackedRecordingPolicyAdapter` → the snapshot's recording slice |

**Rationale**: Orchestrator build-order obligation (verbatim: "replace the
NoTemplateAdapter/template-policy port bindings that 002 …, 005 …, 006 …, and 008
… left") + the four ports exist in code **exactly** as required, each documented
"When 011 lands it REPLACES this binding without changing the interface", and the
`Meeting` model already carries `templateId`/`appliedTemplateConfig`/`requiredSteps`.
Articles XI/XIX are preserved — every consumed interface is repointed **unchanged**;
the `AuditPort` is widened by catalog only, not by interface.

**Alternatives considered**: A new parallel template API the consumers call
directly — rejected (would change the consumers' code, breaking the "interface
unchanged" obligation and Article XI). A single God-resolver returning everything
on `resolve()` and the consumers ignoring their own ports — rejected: the three
meeting-keyed ports (`policyFor(meetingId)` / `defaultPolicyFor(meetingId)`) are
the consumers' frozen contracts; we must satisfy *those*, not bypass them.

### C6 — Consent / attendance / certificate / identity are consumed seams

**Decision**: Where a required step is **consent**, **attendance**, **certificate**,
or **identity check**, the **engine** is owned elsewhere (012 consent, 013
attendance, certificate/identity engines — external/later) and is consumed via a
**seam with a safe default**. The **enforcement that the step happened** (gate +
record) is **owned here** and holds via the safe default, accepting the **real
verdict** when the backing feature lands **without reshaping** this feature.

**Rationale**: Strict numeric build order (depend on a port with a safe default for
not-yet-built capabilities; record the seam) + feature-specific decision ("011
templates need the consent gate owned by 012; reference consent/attendance owned by
012/013"). The existing `ConsentGatePort` bindings (recording 008 = ALLOWED-after-
notice; files 010 = ALLOWED) are the consent seam this feature composes. Article
VIII (consent owned by 012) + Article XV (the gate's enforced/blocked paths are
tested).

**Alternatives considered**: Build consent/attendance here — rejected (violates the
build order; 012/013 own them). Don't enforce until the backend lands — rejected:
the spec's headline requirement is that enforcement does **not** depend on the
backend being live (US2-AS5/SC-010); the **step state** is owned here (a
`MeetingRequiredStep` row), gated and recorded regardless of backend.

### C7 — Authorization: who may select vs. manage templates

**Decision**: **Selecting** a template on meeting creation follows
**meeting-creation authorization** (whoever may create a meeting — Host /
Assistant-as-delegate / Admin / Owner — may select an **available org template**).
**Managing** templates (create-seed, clone, edit) is **Admin/Owner only** (new
`template:manage`). **Reading** the catalog/audit is Owner/Admin/Auditor (new
`template:read`, non-mutating). A non-Admin clone/edit is **denied (`403`)**.

**Rationale**: Personas ("Admin configures org defaults"; "Owner ultimate
authority"; "Host runs sessions") + Article VI (separation of duties — configuring
org-wide defaults is an Admin/Owner duty, distinct from running a session). Letting
any Host edit org templates violates separation of duties; letting only Admins
*select* would block practitioners from using templates.

**Alternatives considered**: Host may edit own-vertical templates — rejected (that
is the V2 per-practitioner override, C2). Auditor may manage — rejected (Auditor is
strictly read-only, Article VI; `template:read` is **not** in
`MUTATING_PERMISSIONS`).

### C8 — Template edits are non-retroactive (snapshot semantics)

**Decision**: A template **edit / deletion / archival** **never** rewrites meetings
**already created** from it — their resolved config + required steps were
**snapshotted at creation** (`Meeting.appliedTemplateConfig` /
`Meeting.requiredSteps` + the per-meeting `MeetingRequiredStep` rows). Only **new**
meetings reflect the edited template.

**Rationale**: 002 already snapshots the applied config "so a later template edit
never rewrites history" (verbatim in `meeting-template.port.ts`), and a meeting's
compliance posture must be a **stable historical fact** for audit/evidence (Article
XIV). A retroactive rewrite would falsify what a past session's posture was.

**Alternatives considered**: Live-pointer (resolve the template at read time) —
rejected as an audit-integrity hazard and a divergence from 002's established
snapshot design. Versioned templates with the meeting pinning a version — deferred
(the snapshot already gives immutability without a version table; a `version`
column is an additive future option, not needed for MVP/V1).

---

## Technology / integration patterns

### R1 — Module shape: a new `TemplatesModule` sibling

**Decision**: A **new `apps/api/src/templates/` module**, a sibling of
`recording/` (008), `chat/` (006), `files/` (010). It owns the `MeetingTemplate`
persistence, the catalog/clone/edit admin surface (`@OrgScoped` +
`TenantPrismaService` + `@RequirePermission`), the Zod config validator, the seed,
and the **four real adapters** (it imports `AuditModule` for the recorder).
`MeetingsModule`, `MediaModule`, `ChatModule`, and `RecordingModule` each **import
`TemplatesModule`** and **repoint** their template-port binding from the safe-default
adapter to the templates-owned one (the precedent: `ChatModule` already repoints
`FILE_LINK_PORT` to the files-owned `FilesFileLinkAdapter`).

**Rationale**: Matches the established sibling-module pattern; keeps the composition
layer in one place; the repoint is the exact `FILE_LINK_PORT` precedent (binding
changes, interface + consumer code unchanged — Article XI).

**Alternatives considered**: Fold templates into `MeetingsModule` — rejected: the
share/chat/recording adapters belong to a cross-cutting composition concern, not to
meetings; a sibling module avoids bloating 002 and keeps each consumer's import
explicit. A `@Global()` module — rejected: only four modules consume it; explicit
imports are clearer and avoid hidden coupling.

### R2 — Where the meeting-keyed adapters read from (the snapshot is the source)

**Decision**: The three **`…(meetingId)`** adapters (share 005, chat 006, recording
008) read the meeting's **`appliedTemplateConfig` snapshot** (written by 002 at
creation) and **project their slice**, validated with Zod at the boundary. They use
the **raw `PrismaClient`** (these run in participant/host token contexts, the
004/006/008 split), reading only `Meeting.appliedTemplateConfig` for the given
`meetingId` (scoped by the meeting row's own org). A **null/legacy/absent** snapshot
→ the **safe default** (preserving the no-template path).

To carry the share/chat/recording/file slices, the **real `MeetingTemplateResolver`**
returns a **superset object** that still structurally satisfies the frozen
`ResolvedTemplateConfig` interface (002 reads only its 5 fields and **spreads the
whole object** into `appliedTemplateConfig` — verified in `meetings.service.ts`:
`appliedTemplateConfig: resolved as unknown as Prisma.InputJsonValue`). The extra
fields ride along in the JSON snapshot; the interface is **unchanged** and 002's
code is **unchanged**.

**Rationale**: This is the only design that satisfies **both** "interface unchanged
/ model not reshaped" **and** snapshot-immutability (C8/SC-002): a later template
edit cannot change what 005/006/008 resolve because they read the **snapshot**, not
the live template. The snapshot is the single source the four ports agree on.

**Alternatives considered**: (a) The three adapters re-resolve the live template by
`Meeting.templateId` — rejected: a later template edit would retroactively change
share/chat/recording defaults (violates C8/SC-002). (b) Widen the
`ResolvedTemplateConfig` **interface** to add the slices — rejected: 002 owns that
type's meaning for its snapshot; widening the interface is a reshape of 002's
contract. Keeping the interface frozen and letting the resolver return a structural
superset is the minimal, drop-in change. (c) Add new columns to `Meeting` for each
slice — rejected: reshapes 002's model (forbidden); the JSON snapshot already exists
for exactly this.

### R3 — `MeetingTemplate` persistence: one row, one JSON `config`, validated on write

**Decision**: A single additive model `MeetingTemplate` (org-scoped, `vertical`
enum, `name`, `description`, `status` ACTIVE|ARCHIVED, a single **`config` Json**
column, attribution + timestamps). The `config` is **validated on write with Zod**
(`MeetingTemplateConfigSchema` in `packages/shared`) — a malformed config (unknown
admission policy, unknown layout, unrecognized required-step type, out-of-range
reminder offset, contradictory posture) is **rejected (`422 TEMPLATE_CONFIG_INVALID`)
with a localized reason** so an invalid template can never be stored or selected.
Required steps are stored **inside** `config.requiredSteps[]` (validated together).

**Rationale**: A JSON config validated by a shared Zod schema is the
**no-migration-churn** mechanism (FR-003/SC-014): adding a vertical or a config
field is a schema-version change in code + seed data, **not** a Prisma migration.
Article XVII (boundary validation) is met by Zod-at-write; the global
`ValidationPipe` handles the DTO envelope, Zod handles the structured `config`
(the established "class-validator DTO + Zod for structured payloads" split).

**Alternatives considered**: Normalized columns/tables per config field — rejected
(every new vertical/field = a migration; violates no-churn). Storing required steps
in a separate template-child table — rejected for the template definition (the
config is one validated unit); **but** the per-**meeting** required-step *state* IS
a separate row (R4) because it has lifecycle (satisfied/blocked) and must be audited
+ gated independently.

### R4 — Required-step enforcement: a per-meeting `MeetingRequiredStep` state row

**Decision**: At meeting creation, for each `config.requiredSteps[]` entry, this
feature writes a **`MeetingRequiredStep`** row (org-scoped, `meetingId`,
`stepType`, `status` PENDING|SATISFIED|BLOCKED, satisfaction attribution + time,
the resolved backing-seam verdict, a `correlationId`). The **gate** at each
dependent lifecycle point (e.g. recording start checks the `consent` step; the
admit/start lifecycle checks `intake`) reads this row: PENDING ⇒ **block (`409
REQUIRED_STEP_NOT_SATISFIED`)**; SATISFIED ⇒ proceed. **Satisfying** a step flips
PENDING→SATISFIED **idempotently** (a duplicate is a no-op; the gate stays open) and
emits `template.required_step_satisfied`. A **bypass attempt** emits
`template.required_step_blocked` and is refused. The step's **satisfaction source**
is the seam's safe default now (consent gate ALLOWED-after-notice; attendance /
certificate / identity recorded-and-gated) and the **real verdict** when the backing
feature binds — **no reshape** of this row.

**Rationale**: A dedicated state row is required because a required step has
**lifecycle** (must be satisfied once, gates an action, is audited on both
satisfaction and bypass, must be idempotent — FR-014..FR-019, SC-003/SC-004/SC-010).
Snapshotting the **list** onto `Meeting.requiredSteps` (002's existing field) keeps
the *declared set* immutable (C8); the **state rows** track *satisfaction*.

**Alternatives considered**: Track satisfaction only in the audit log (no state
row) — rejected: the gate needs a fast, idempotent "is this step satisfied?" read,
and idempotency (FR-018) needs a unique key (`@@unique([meetingId, stepType])`).
Reuse `Meeting.requiredSteps` (a `String[]`) as mutable state — rejected: that
field is the **snapshot of the declared list** (must stay immutable for C8); state
belongs in its own append-evolving row.

### R5 — Audit: a new `TEMPLATE_ACTIONS` catalog + typed constructors, emitted through the unchanged recorder

**Decision**: Add `TEMPLATE_ACTIONS` to `packages/shared/src/audit.ts` (a frozen
`as const` array + a `TemplateAction` union member added to `AuditEventInput.action`),
add it to the API recorder's `KNOWN_ACTIONS` allowlist
(`audit-recorder.service.ts`), and add typed event constructors in
`apps/api/src/audit/template-events.ts` (mirroring `recording-events.ts` /
`file-events.ts` — facts/ids only, never config content beyond labels/ids).
Actions: `template.created`, `template.cloned`, `template.updated`,
`template.archived`, `template.selected` (a meeting was created from a template),
`template.required_step_satisfied`, `template.required_step_blocked`.

**Rationale**: This is the **exact** pattern 010 used to add `FILE_ACTIONS` (catalog
+ allowlist + typed constructors); the `AuditPort` interface is **frozen** (Article
XI) — only the catalog widens, so events are hash-chained by the live 009 backbone
the moment they emit (Article XIV). The recorder validates `event.action` against
`KNOWN_ACTIONS`, so the catalog MUST be widened or the record throws.

**Alternatives considered**: Reuse `MEETING_ACTIONS` for template selection —
rejected: template lifecycle (create/clone/edit/archive) and required-step events
are a distinct trust domain (catalog hygiene; the audit-coverage suite asserts each
action belongs to a known catalog). A separate audit store — rejected (Article XIV:
exactly one hash-chained store; this feature emits through it).

### R6 — Tenant isolation on every template surface

**Decision**: `MeetingTemplate` and `MeetingRequiredStep` are added to
`packages/database/src/tenant.ts` `TENANT_OWNED_MODELS`, so the admin
catalog/clone/edit/read surfaces (`@OrgScoped` + `TenantPrismaService`) are
**auto-scoped** by org at the data-access layer. The resolver and the three
meeting-keyed adapters scope by the meeting row's own `organizationId` (resolving a
`templateId` that belongs to a **different** org → **not selectable**, resolves as
the plain default / `404` on select, never applies a foreign template — FR-007).
Selecting a foreign `templateId` at creation is refused (the template lookup is
org-scoped; a non-matching id is treated as not found).

**Rationale**: Article VII (isolation by construction at the data-access layer, not
per-handler). The `TENANT_OWNED_MODELS` mechanism is the established enforcement for
every prior feature's models.

**Alternatives considered**: Per-handler org checks — rejected (Article VII requires
data-access-layer enforcement). Allowing cross-org template *cloning* for a future
"marketplace" — explicitly out of scope (tenant isolation is absolute; FR-001/SC-013).

### R7 — Seeding the tele-therapy template

**Decision**: Seed the tele-therapy template **per organization** via an idempotent
seed path: a `TemplatesService.ensureSeeded(orgId)` (idempotent upsert keyed by
`(organizationId, vertical, name)`), invoked by the existing DB seed script for dev
and exposed for tests via a helper. The seeded config: `admissionPolicy:
WAITING_ROOM`, `recordingDefault: false`, `recording.recordByDefault: false`,
`recording.playbackAudience: ['HOST','ADMIN']`, `recording.retentionDefaultDays:
null` (014 default), `recording.consentNoticeKey:
'session.recording.consent.telehealth'`, `layoutMode: 'SPEAKER'`, `share.permissionMode:
'HOST_ONLY'`, `chat.announceMode: 'HOST_ONLY'` + therapy canned messages +
the "confirm consent" compliance prompt (i18n keys), `filePermissionDefault:
'PRIVATE'`, `reminderOffsetsMinutes: [1440, 60]` (24h + 1h follow-up),
`requiredSteps: ['intake','consent']`.

**Rationale**: Per-org seeding keeps tenant isolation intact (no shared global
template) and matches "an organization has a catalog". Idempotent upsert satisfies
Article XII (re-seeding does not duplicate). The strings are **i18n keys**, not
literals (FR-022).

**Alternatives considered**: A single global template shared across orgs — rejected
(violates org-scoping). Hard-coding the config in the resolver — rejected (it must
be a stored, clone-and-editable row, US5).

### R8 — File-permission defaults (010 has no template seam)

**Decision**: The template's **file-permission default** (`config.filePermissionDefault:
'PRIVATE' | 'HOST_AND_ADMIN' | …`) is carried in the config and snapshotted, but
**010 exposes no `FILE_TEMPLATE_POLICY_PORT`** to repoint tonight — files are
**already default-deny/private by construction** (the `File` model has no "public"
toggle; visibility is an explicit grant). So the template's file default is recorded
in the snapshot (and surfaced in the UI as the documented posture) and is **honored
by the existing default-deny file model** without a new binding. If 010 later adds a
template-driven default-grant seam, this feature repoints it from the snapshot (the
config field already exists — no churn).

**Rationale**: Build order — only four template ports exist (002/005/006/008); files
have no such port. The therapy "private file defaults" outcome is already true by
010's default-deny design, so no new wiring is needed for MVP; the config field
future-proofs a 010 seam.

**Alternatives considered**: Add a `FILE_TEMPLATE_POLICY_PORT` to 010 now — rejected
(010 is already built; adding a port to it is out of this feature's scope and the
file model already defaults private). Omit the file-permission field — rejected: the
spec lists it as a composed default (FR-003) and a future seam needs it; carrying it
in the validated config is zero-cost and no-churn.

### R9 — Reminder flow, retention default, plan-tier (consumed seams)

**Decision**: The template **prescribes** `reminderOffsetsMinutes` (carried via the
existing `ResolvedTemplateConfig.reminderOffsetsMinutes`; **002 schedules**, **016
delivers** — this feature only sets the default). The template **names** a recording
**retention default** (`recording.retentionDefaultDays`, honored by 008's retention
seam / **014** value with a safe default). **Plan-tier gating** of templates (count
/ available verticals) is a **015 seam** with a safe default (all seeded templates
available) — not built tonight.

**Rationale**: Strict build order — 016/014/015 own delivery/value/quota; this
feature sets defaults consumed through existing seams. 002's resolver already wires
`reminderOffsetsMinutes` into scheduling (verified in `meetings.service.ts`).

**Alternatives considered**: Schedule/deliver reminders here — rejected (002/016
own them). Build a plan-limits gate — rejected (015 owns it; safe default tonight).

### R10 — Frontend: picker (web + admin) + clone-and-edit editor (admin), i18n namespaces

**Decision**: **Template picker** on meeting creation in `apps/web` (and `apps/admin`
meeting creation), driven by a `GET …/templates` list over `@repo/api-client` +
TanStack Query, MSW-mocked from the OpenAPI contract. **Clone-and-edit editor** in
`apps/admin` (a new `apps/admin/src/pages/templates/` page) with **RHF + Zod**
mirroring the shared `MeetingTemplateConfigSchema`. Vertical-aware
labels/prompts come from **react-i18next** keys under a `templates`/per-vertical
namespace (en + hi). Accessibility: selectable templates + required-step indicators
**not by color alone**, keyboard-navigable (WCAG 2.2 AA).

**Rationale**: Article XIX (generated client only), Article XX (MSW from contract),
Article II + cross-cutting i18n/a11y. The admin editor mirrors the existing
`apps/admin/src/pages/{recordings,files,settings}` shape.

**Alternatives considered**: A bespoke fetch layer — rejected (Article XIX). A
visual drag-and-drop builder — that is **V2** (out of scope); V1 is RHF + Zod
clone-and-edit within the shipped vertical schema.

### R11 — Error codes & HTTP semantics

**Decision**: Add to `apps/api/src/common/error-codes.ts`:
`TEMPLATE_CONFIG_INVALID` (**422** — malformed config on create/clone/edit),
`TEMPLATE_NOT_FOUND` (**404** — unknown/cross-org/archived template on select or
read; cross-org is indistinguishable from nonexistent, the 001 convention),
`REQUIRED_STEP_NOT_SATISFIED` (**409** — a gated action attempted before its
required step is satisfied), `REQUIRED_STEP_BYPASS_DENIED` (**403** — an attempt to
bypass/skip a required step). Authorization failures reuse the existing
`PERMISSION_DENIED` (**403**). The typed `AppException` envelope is unchanged.

**Rationale**: Matches the established `RECORDING_*` / `FILE_*` code style (clients
branch on `code`, never `message`); 403 = authorization/no-bypass, 409 = invalid
state transition (Article XII), 422 = malformed config (the validation-failure code
family), 404 = not-found/cross-tenant.

**Alternatives considered**: Reuse `VALIDATION_FAILED` for config — rejected: a
distinct `TEMPLATE_CONFIG_INVALID` lets the editor surface a localized,
field-specific reason (SC-009). Use 400 for the unsatisfied step — rejected: it is an
invalid *state transition* (409 per Article XII), not a malformed request.

### R12 — Testing strategy

**Decision**: API black-box specs over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres, with the consent/attendance/
certificate/identity seams bound to their **safe-default adapters** (or a test stub
flipping "not satisfied"). **Drop-in contract tests** for each of the four real
adapters (mirroring the 006 `chat-file-link-port.spec.ts` shape): assert the
template path returns the template's slice **and** the no-template path returns the
safe default **and** the interface is unchanged. A **snapshot-immutability** test
(create → edit template → assert the earlier meeting's applied config + required
steps + the three adapters' resolved values are unchanged). A **required-step
enforcement** suite (block before satisfaction, unblock after, bypass refused +
recorded, idempotent re-satisfy, seam-default still gates). A **tenant-isolation**
suite spanning list/select/apply/clone/edit/audit. A **config-validation** suite
(valid + each malformed case). A **tele-therapy end-to-end** test. Web/admin: Vitest
+ RTL, **MSW from the OpenAPI contract**, for the picker + the clone-and-edit editor
(a11y + i18n asserted). The TEST gate runs package suites **sequentially**
(`pnpm -r --workspace-concurrency=1 test`); admin/web UI flakiness under load is
re-run in isolation before being treated as a defect.

**Rationale**: Article XV (highest coverage on a compliance-critical path, incl.
negative cases) + the drop-in contract-test precedent + the orchestrator's test-gate
+ flakiness guidance.

**Alternatives considered**: Mock the recorder in adapter tests — rejected for the
emit-through tests (we assert events land in the live hash-chained store, the 010
precedent); a stubbed recorder is fine only for pure unit tests of the constructors.

---

## Summary of decisions feeding Phase 1

- New **`TemplatesModule`** sibling owns `MeetingTemplate` + `MeetingRequiredStep`,
  the Zod config validator, the seed, the admin catalog/clone/edit surface, and the
  **four real adapters** (R1).
- The four consumers **import `TemplatesModule`** and **repoint** their port binding
  (interface + consumer code unchanged) — the `FILE_LINK_PORT` precedent (C5/R1).
- The three meeting-keyed adapters read the **`appliedTemplateConfig` snapshot**
  (002 writes it from the resolver's structural-superset return) → **snapshot
  immutability** holds (R2/C8).
- `config` is **one validated JSON** (shared Zod schema) → **no migration churn**
  for new verticals/fields (R3); required-step **state** is a per-meeting row (R4).
- `TEMPLATE_ACTIONS` widens the shared catalog + the recorder allowlist; events
  hash-chain through the **unchanged** 009 recorder (R5).
- Tenant isolation via `TENANT_OWNED_MODELS` + org-scoped resolution (R6); seed is
  **per-org, idempotent** (R7).
- File default is config-only (010 has no seam yet; files already default-deny —
  R8); reminders/retention/plan-tier are **consumed seams** (R9).
- Frontend: generated-client picker + RHF/Zod admin editor + i18n namespaces, MSW
  from contract (R10); typed error codes 403/404/409/422 (R11); test strategy R12.
