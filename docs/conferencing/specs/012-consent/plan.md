# Implementation Plan: Consent, Notices & Acknowledgments

**Branch**: `012-consent` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/012-consent/spec.md`

## Summary

Feature 012 makes **informed consent a provable, enforced precondition for
participation** — the compliance spine the regulated verticals (tele-therapy,
tele-law, education, fitness/coaching) cannot operate without. It introduces a
**versioned, org-scoped `ConsentPolicy`** (a vertical/role-scoped named notice), an
immutable `ConsentPolicyVersion` (a monotonic version + `effectiveFrom` + localized
body), and an **append-only `ConsentRecord`** acceptance log (accept / decline /
withdraw), and it enforces them as a **default-deny gate at join** that composes with
lobby admission (003) and the template CONSENT required step (011): the **LATEST
effective version** of every required policy must be accepted or **entry is denied**
(`403 CONSENT_REQUIRED`), and **a version bump invalidates stale acceptances**.
Withdrawal is a first-class, DPDP-aligned action recorded immutably; decline holds the
person in the lobby; both are recorded. It ships **one vertical fully (tele-therapy)**
and designs the policy/record/gate so 2–3 more verticals and the V1/V2 guardian flow
add **no schema change**.

**This feature OWNS consent** — the single most important architectural consequence is
an explicit **build-order obligation**. It **replaces the three safe-default
`ConsentGatePort` stubs** that features 008, 010, and 011 each left behind (built before
consent existed, each documented "when 012 lands it REPLACES this binding without
changing the interface"), **adds** the one missing seam on 004, and **completes the two
seams 009 authored for it**. Each replacement is a **drop-in** — the interface is
consumed **unchanged**, the consuming feature's model is **not reshaped**, the
**no-required-consent path still returns the safe default**, and **ambiguity ⇒ BLOCKED +
logged** (default-deny):

1. **008 `CONSENT_GATE_PORT` (`AllowAfterNoticeConsentGateAdapter` →
   `RecordingConsentGateAdapter`).** Recording-start now reflects **actual
   per-participant, versioned consent** (`ALLOWED` / `BLOCKED` / `HOLD`) instead of
   always-`ALLOWED`-after-notice — without reshaping the recording / indicator / access /
   retention model (008's indicator + consent-prompt invariants hold even when
   record-by-default is ON).
2. **010 `CONSENT_GATE_PORT` (`PermissiveConsentGateAdapter` →
   `FileConsentGateAdapter`).** A consent-gated document exchange is **BLOCKED** at
   upload-authorize when the required consent is unaccepted, and the verdict is recorded
   in the existing `File.consentGateOutcome` — without reshaping the file model.
3. **011 `TEMPLATE_CONSENT_GATE_PORT` (`AllowAfterNoticeTemplateConsentGateAdapter` →
   `TemplateConsentGateAdapter`).** A template **CONSENT** required step is satisfied
   **only** on a genuine acceptance (`ALLOWED`), `BLOCKED` otherwise — feeding 011's
   existing `MeetingRequiredStep` gate and `template.required_step_satisfied` /
   `template.required_step_blocked` events — without reshaping the templates feature.

It also **adds the one consent seam 004 lacks** (built before 012): the additive
`JOIN_CONSENT_GATE_PORT` on `MediaService.mintToken` (the true "connected to the
session" moment, which already default-denies any non-ADMITTED identity) — bound in
`MediaModule` to a safe-default no-op (`AllowAllJoinConsentGateAdapter`) and **repointed**
by `ConsentModule` to the real `JoinConsentGateAdapter`. This is the smallest additive
change that makes the join gate server-authoritative, mirroring exactly how 008 added
`REQUIRED_STEP_GATE_PORT` to recording. And it **completes the two 009 seams**: it
**creates the `consent_record` table** so 009's already-authored, `to_regclass`-guarded
BEFORE-UPDATE/DELETE append-only **trigger template binds automatically**, and it
**populates the 009 session evidence-pack consent seam** (`EvidencePackService` returns a
final pack shape with a `consent: ConsentEvidenceDto[]` field, currently `[]`). All four
adapters compute their verdict from a **single `ConsentEvaluator`** over the same
version-pinned `ConsentRecord` rows — one source of truth.

**This is a new sibling module (`ConsentModule`)**, exactly the relationship
`apps/api/src/recording/` (008), `apps/api/src/files/` (010), and
`apps/api/src/templates/` (011) have. It **reuses, does not redefine**, the established
seams: the `AuditRecorder` port (AuditModule — the live hash-chained 009 backbone); the
**public token-in-handler** pattern for the participant session surface (the 002
`meeting_host`/`guest_session` token verified in-handler, raw client, org claim — the
004/006/008/010/011 split); the `@OrgScoped` + `TenantPrismaService` +
`@RequirePermission` pattern for the admin policy catalog / version / retire / evidence;
the `AppException` typed error envelope. **New persistence is additive only**:
`ConsentPolicy`, `ConsentPolicyVersion`, `ConsentRecord`, two enums
(`ConsentDecision`, `ConsentPolicyStatus`), and three back-relations on `Organization`.
**No existing 001–011 model is rewritten** — the recording/file/template gate interfaces
and `Meeting.requiredSteps` / `MeetingTemplate.config.consentNoticeKey` /
`File.consentGateOutcome` already exist and are **consumed/populated**, not changed.

The **retention/erasure execution** (014/010), the lobby admission engine (003), the
required-step state machine + satisfy surface (011), the recording/file models (008/010),
and the audit hash chain + evidence-pack assembly (009) are all consumed via
**ports/seams with safe defaults** and recorded under **Deferred dependencies**. The
**full guardian / third-party consent capture flow** is **V1/V2 and NOT built** (the
`ConsentRecord` is designed to carry an acting-party-distinct-from-subject + a
relationship/basis so it lands without reshape); **tele-law, education, and
fitness/coaching** are **designed-for** (the same policy/record/gate carries them as
content + scope) but only **tele-therapy** ships fully for MVP.

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.
Backend ESM (`"type": "module"`, module NodeNext).

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · Prisma 7.8 +
`@prisma/adapter-pg` (the `ConsentPolicy` / `ConsentPolicyVersion` / `ConsentRecord`
models + 2 enums are additive; `ConsentRecord` is DB-immutable via 009's append-only
trigger) · `@nestjs/swagger` → OpenAPI 3.1 (the admin policy plane
`/orgs/:orgId/consent-policies*` + the participant session plane
`/session/:meetingId/consent*` + withdrawal/erasure; the join gate rides 004's unchanged
media-token path) · `class-validator` / `class-transformer` DTOs (global `ValidationPipe`
whitelist+forbidNonWhitelisted) for every request envelope. Frontend: React 19 + Vite,
react-router v7, TanStack Query v5 over `@repo/api-client`, **RHF + Zod** for the admin
policy editor, react-i18next (en + hi). Pino structured logs + correlation ids;
`console.log` not used. **No new runtime dependency is introduced** — the four port
replacements are DI rebindings, the audit emit reuses the unchanged recorder, and the
append-only enforcement reuses 009's already-authored trigger.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `ConsentPolicy`
(org-scoped, opaque id + stable `key`, `vertical` reusing `TemplateVertical`, optional
`audienceRole` reusing `OrgRole`, `status` ACTIVE/RETIRED), `ConsentPolicyVersion`
(immutable published version — monotonic `version`, `effectiveFrom`, localized
`bodyI18nKey`/`bodyByLocale`, `acknowledgmentLabelI18nKey`), `ConsentRecord`
(append-only decision log — subject member/guest, exact policy+version, decision,
acting party, relationship/basis, meeting/occurrence context, correlationId), and enums
`ConsentDecision` (ACCEPT|DECLINE|WITHDRAW), `ConsentPolicyStatus` (ACTIVE|RETIRED).
**`ConsentRecord` carries `@@map("consent_record")`** so the physical table is exactly
the unquoted lowercase name 009's trigger references (the other two keep PascalCase like
the rest of the schema). `TemplateVertical` (011) and `AuditActorType` (001) are
**reused, not redefined**. No existing model is rewritten; back-relations are added to
`Organization` only (`ConsentRecord` references guest/meeting/occurrence by **id only**,
no FK relation field — the pseudonymous-ref convention, so the subject id survives guest
erasure as evidence). See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres (`DATABASE_URL` →
`postgresql://videomeet:videomeet@localhost:5434/videomeet`); the retention/erasure
(014/010) seam bound to its **safe-default no-op adapter** (`RecordOnlyErasureAdapter`).
**Drop-in contract tests** for each of the three real gate adapters + the additive join
gate prove the consent path BLOCKS when required-and-unaccepted, the no-policy path
returns the safe default, and the interface is unchanged. A **tamper-attempt
immutability** test (a direct `UPDATE`/`DELETE` on `consent_record` → refused by the
009 trigger, SC-005) — which also **reconciles the pre-existing 009
`consent-record-template.spec.ts`** (the simulated-table test) so it no longer
DROP/clobbers the now-real table. A **join-gate** suite (required-consent meeting →
un-accepted identity denied a media credential 403; accept → unblocks; decline → held +
recorded; no-policy → not gated). A **version-bump** suite (v1 accept no longer satisfies
v2; fresh v2 accept unblocks; version-pinned; future-dated draft does not invalidate). A
**withdrawal** suite (immutable record, prior accept retained, future joins blocked,
in-session new-recording denied via the US5 gate, host notified, erasure request recorded
+ routed, not force-deleted). An **evidence** suite (pack consent seam populated, redacted
by role, Auditor read-only, tenant isolation). An **audit-coverage** suite (every
decision + supersession hash-chained, no body in payload). An **RBAC/tenancy** suite
(`consent:manage` = Owner/Admin MFA-gated, `consent:read` held by Auditor read-only,
cross-tenant denied on every surface). Web/admin: Vitest + @testing-library/react, HTTP
**MSW-mocked from the OpenAPI contract** (the pre-join non-dismissable consent dialog
with a11y + i18n; the admin policy editor/versioning + auditor acceptances view). The
TEST gate runs package suites **sequentially** (`pnpm -r --workspace-concurrency=1
test`); admin/web UI flakiness under load is **re-run in isolation** before being treated
as a defect.

**Target Platform**: Linux server (NestJS API, in-region AWS Mumbai per DPDP) + modern
evergreen browsers (web/admin SPA). Policies, versions, consent records, and the
`consent.*` events reside **in-region** (the single-region residency baseline — Article
IV).

**Project Type**: Web application — NestJS API + two React SPAs in the existing pnpm
monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`, `packages/*`
layout. The API change lives in a **new** `apps/api/src/consent/` module (a sibling, like
`apps/api/src/recording/`, `apps/api/src/files/`, `apps/api/src/templates/`).

**Performance Goals**: The join gate and the three per-action gates each resolve via the
single `ConsentEvaluator`: the required-policy set is a small indexed read, the
currently-effective version is an indexed `(organizationId, policyId, effectiveFrom)`
lookup, and the standing decision is a single indexed "latest `ConsentRecord` for
`(organizationId, subjectKey, policyVersionId)` desc" read — sub-request, no live
external call on any path (every external dependency is behind a port with a safe
default). The admin catalog/version/retire and the acceptances read/export are
sub-request DB operations.

**Constraints**: **Default-deny / least privilege** — authoring/versioning/retiring a
policy and acting on a verified data-principal request are Owner/Admin only
(`consent:manage`, MFA-gated); an Auditor is **strictly read-only** (`consent:read`, NOT
in `MUTATING_PERMISSIONS`); the subject acts for themselves via the session token. The
join gate **denies entry unless the LATEST effective version of each required policy has
an outstanding accept** (`403 CONSENT_REQUIRED`); an **ambiguous/unknown** consent state
resolves to **BLOCKED + a recorded event** (Article I). **Append-only / immutable** —
consent records are DB-enforced append-only (009's trigger refuses UPDATE/DELETE in-band,
SC-005); a change of mind is a **new** record; a published version's body is never edited
in place (a service invariant + a snapshot-immutability test). **Version-pinned
acceptance** — a version bump invalidates stale acceptances; an accept of v1 never
satisfies an effective v2 (no silent grandfathering, no premature invalidation by a
future-dated draft). **Tenant isolation at the data-access layer** on every consent
surface (author/version/retire/accept/decline/withdraw/view/export/audit) — a foreign
org's id is `404 CONSENT_POLICY_NOT_FOUND`, indistinguishable from nonexistent (Article
VII). **Interface-frozen replacements** — none of the three gate ports' signatures change
and no consuming model is reshaped; the join seam is purely additive (Article XI).
**Idempotency** — recording a decision is idempotent **in effect** (the latest decision
for a `(subject, version)` governs; a duplicate does not double-effect; a withdraw with no
outstanding accept is a recorded no-op-effect or a typed `409`); an invalid version
transition is `409 CONSENT_VERSION_CONFLICT` (Article XII). All user-facing consent
strings are **i18n keys** (en + hi, never literals); the join dialog is
**non-dismissable until acknowledged** and meets **WCAG 2.2 AA** (keyboard-navigable,
screen-reader operable, required state not by color alone).

**Scale/Scope**: **MVP slice** — the versioned org-scoped `ConsentPolicy` + immutable
`ConsentPolicyVersion` + append-only `ConsentRecord` (US1/US2/FR-001..FR-008); the
**server-authoritative join gate** (US1/FR-010..FR-013) incl. the no-policy safe default
and accept/decline; **version-aware re-collection** + the admin policy plane
(US2/FR-012); **immutable, exportable evidence + the 009 pack consent seam** (US3/FR-022,
FR-023) incl. the tamper-attempt + Auditor-read-only + tenant-isolation negatives; the
**three real gate replacements + the additive join seam** (US5/FR-018..FR-021); the
**tele-therapy** telehealth-consent policy seeded/exercised end-to-end; the web pre-join
dialog + admin policy editor + auditor acceptances view. **V1 slice** — **withdrawal**
(self-service + Admin-on-behalf) honoring DPDP with the in-session effects via the US5
gates + the **erasure-request seam** routed to a safe-default no-op (US4/FR-015..FR-017);
**designed-for** tele-law / education / fitness policies added as **content + scope** (no
schema change); the guardian/third-party record fields **modeled** so the full flow lands
without migration churn (FR-027/SC-012). **Out of scope (documented, unimplemented)**:
the **full guardian / third-party consent capture/verification ceremony** (V1/V2 — the
record is designed to accommodate it, no reshape); **cross-regime consent specifics
beyond DPDP** (HIPAA/GDPR overlay additively later); **policy authoring as rich documents
/ e-signature** (the acknowledgment + immutable record is the evidence mechanism); the
engines behind seams — **retention value + legal hold + the server-authoritative
deletion/erasure execution** (014/010 — this feature *records + routes* the request), the
**lobby admission engine** (003 — consumed), the **required-step state machine + satisfy
surface** (011 — consumed), the **recording/file models** (008/010 — consumed), and the
**audit hash chain / append-only trigger mechanism / evidence-pack assembly** (009 — this
feature *creates the table the trigger binds to*, *emits* through the unchanged recorder,
and *populates* the pack's consent portion). All consumed via ports/the existing
interface with safe defaults (see **Deferred dependencies**).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design (below). Result:
**PASS** — no NEW exceptions required. The only standing exception was the
audit-store-via-port reuse recorded for Article XIV in feature 001's plan — already
**discharged** by feature 009 (the hash-chained backbone is live): this feature emits
through the already-hardened recorder **and** binds the append-only enforcement 009
authored for `consent_record`, so even the inherited seam no longer applies. Complexity
Tracking is empty.*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | Consent is a **default-deny precondition** for connection: the join gate denies a media credential unless the latest required version is accepted; decline holds the person in the lobby; an **ambiguous/unknown** consent state resolves to **BLOCKED + a recorded event** (`consent.join_denied`). An insecure deviation is impossible by default — the server gate is the non-bypassable backstop behind the UI prompt; there is no "admit un-consented" path. |
| **II — Niche-aware UX** | PASS | The notice **content, labels, and prompts adapt to the vertical/role** (telehealth consent vs. confidentiality acknowledgment vs. recording + code-of-conduct) via **i18n keys + the policy's scope** (`vertical` + optional `audienceRole`) — the mechanism is identical across verticals (one code path; the delta is content + scope), so core consent is **never generic-only** and there is no per-vertical fork (FR-004/FR-025). |
| **III — Low-friction joining** | PASS | Consent is exactly the **justified-by-compliance** friction Article III permits before a one-time visitor connects: a guest still joins from a link; the only added step is the required acknowledgment. **Declining holds** (rather than hard-denies) so a reconsideration proceeds without a new link, preserving low friction where compliance allows (C1). |
| **IV — Compliance posture first (DPDP)** | PASS | This feature **is** the compliance spine: recorded lawful basis (consent), **explicit + versioned + timestamped** acceptance, **re-collection on version change**, **withdrawal** as a first-class data-principal right, and **erasure requests recorded + routed** (not executed here) (Article VIII/IV). Policies/records/events reside **in-region**. Data minimization: the audit payload + the evidence pack carry **which policy/version, who, when** — never the private notice body beyond its identity/version (FR-009/SC-010). HIPAA/GDPR overlay additively later (out of scope). |
| **V — Workflow over bloat** | PASS | Consent **measurably helps** a specialist prove compliance (immutable, exportable, pack-seamed evidence of exactly which version was accepted, by whom, when) and **deliver a session safely** (consent gates the connection + recording + files + the template step). It composes the existing lobby/template/recording/file/audit capabilities rather than re-implementing them. The full guardian ceremony + cross-regime specifics + e-signature are **not built** to keep the slice focused (the tasks note). |
| **VI — Least privilege / default-deny** | PASS | **Managing** policies + acting-on-behalf is Owner/Admin only (`consent:manage`, MFA-gated/privileged); **reading/exporting** evidence is Owner/Admin/Auditor (`consent:read`, non-mutating — the Auditor read-only invariant preserved, **NOT** in `MUTATING_PERMISSIONS`); **giving/declining/withdrawing one's own consent** follows the session token (a guest has no membership). A non-Admin author/version/retire/on-behalf and any Auditor mutation are **denied + recorded** (FR-005/FR-024). Ambiguity resolves to deny + log. |
| **VII — Multi-tenant isolation** | PASS | `ConsentPolicy`/`ConsentPolicyVersion`/`ConsentRecord` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the admin/evidence surfaces auto-scope at the data-access layer; the join/per-action gates scope by the meeting/token org via the raw client (the 004/006/008/010/011 split). A foreign org's policy/version/record is `404 CONSENT_POLICY_NOT_FOUND` (indistinguishable from nonexistent). No org can author, version, accept, withdraw, view, export, or audit another's consent on **any** surface (FR-028/SC-007). |
| **VIII — Privacy & consent first-class** | PASS | **This feature owns it.** Consent is **explicit** (an affirmative acknowledgment), **versioned** (`ConsentPolicyVersion` monotonic + `effectiveFrom`), **timestamped** (`ConsentRecord.createdAt`), and **re-collected when the governing version changes** (the version-pinned gate invalidates stale acceptances — FR-012/SC-003). **Consent records are append-only** — DB-enforced by the BEFORE-UPDATE/DELETE trigger 009 authored, which **binds automatically** once this feature creates the `consent_record` table (FR-007/SC-005). |
| **IX — Data minimization & retention** | PASS (seam) | Consent records record **only** the decision facts (subject, policy+version, decision, actor, timestamp, correlationId) — never the notice body. **Withdrawal** invalidates consent going forward; an **erasure** request is **recorded + routed** to the `RETENTION_ERASURE_PORT` seam (a safe-default no-op until **014/010** own the executor) — this feature **never force-deletes** artifacts, so deletion stays under the per-data-class retention/legal-hold policy 014/010 own (deferred). |
| **X — Server-authoritative scheduling** | PASS (seam) | This feature owns **no scheduling tick**. The only time-relevant rule — "the **currently-effective** version (greatest `effectiveFrom <= now`) governs" — is a **deterministic read at evaluation time**, not a fired event (a future-dated draft simply isn't effective yet; no scheduler invalidates acceptances). Erasure **execution** (a scheduled deletion) is owned by 014/010 (deferred). Decision recording is server-decided + idempotent (Article XII). |
| **XI — Contract-first API** | PASS | The admin policy plane + the participant session plane + withdrawal/erasure are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated + committed; frontends consume the generated client only. **The three gate ports' interfaces are consumed UNCHANGED** — only each consuming module's `useClass`→`useExisting` binding is repointed (the `FILE_LINK_PORT` precedent); the join seam is purely **additive** (one new port + one `mintToken` call + a safe-default adapter, the exact pattern 008 used for `REQUIRED_STEP_GATE_PORT`). **The `AuditRecorder` contract is unchanged** — `CONSENT_ACTIONS` is added to the shared catalog + the recorder allowlist, not to the interface. |
| **XII — Idempotency & safe retries** | PASS | Recording a decision is **idempotent in effect** — the **latest** decision for `(subject, policyVersion)` governs; a duplicate accept/withdraw does not double-effect (the API returns the current standing); a `WITHDRAW` with no outstanding `ACCEPT` is a recorded no-op-effect (or a typed `409 CONSENT_DECISION_NOT_APPLICABLE` — the chosen behavior is asserted in tests). **Invalid state transitions are explicit `409`** — a non-monotonic / non-effective version publish or a version-pinned accept of a superseded version returns `409 CONSENT_VERSION_CONFLICT`, never silently coerced. Re-authoring a `key` is a `409` duplicate (or idempotent seed); re-retiring is a no-op. |
| **XIII — Observability** | PASS | Every consent request carries the `x-correlation-id` (existing middleware), stamped on the emitted `consent.*` audit event and the `ConsentRecord.correlationId`; logs are structured Pino with PII/secret redaction; `console.log` is not used (lint-enforced). |
| **XIV — Tamper-evident audit log** | PASS | Every consent **decision** (`consent.accepted`/`declined`/`withdrawn`), **policy lifecycle** (`policy_published`/`version_published` supersession/`policy_retired`), **default-deny** at the join gate (`consent.join_denied`), and **erasure request** (`consent.erasure_requested`) are emitted through the **unchanged** `AuditRecorder` (the live hash-chained 009 backbone) under a new `CONSENT_ACTIONS` catalog added to `KNOWN_ACTIONS`; each lands **hash-chained**, payload carries **facts/ids/labels only** — never the notice body. **Consent records share the same append-only enforcement** — this feature creates `consent_record`, to which 009's BEFORE-UPDATE/DELETE trigger binds (in-band UPDATE/DELETE refused). |
| **XV — Tests are mandatory** | PASS | Consent is the compliance spine — the negative paths are the proof. Critical/negative tests: the **join gate** (un-accepted → denied a credential 403, accept → unblocks, decline → held + recorded, no-policy → not gated); **version bump** (v1 no longer satisfies v2, fresh accept unblocks, version-pinned, future-dated draft does not invalidate); the **tamper-attempt** immutability (UPDATE/DELETE refused by the trigger, SC-005); the **three drop-in** replacements + the join seam (required-and-unaccepted → BLOCKED, no-policy → safe default, interface unchanged, consumer invariants intact); **withdrawal** (immutable, prior accept retained, future joins blocked, in-session new-recording denied, host notified, erasure recorded + routed not executed); **evidence** (pack seam populated/redacted, Auditor read-only, tenant isolation); **audit coverage** (every decision + supersession hash-chained, no body); **RBAC/tenancy** across every surface. Listed in [quickstart.md](./quickstart.md), traced in tasks.md. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name consent`). **Ordering constraint**: the three models FK to `Organization` (001) and reference guest identities (001) + meetings/occurrences (002) and reuse `TemplateVertical` (011), so the migration prefix MUST sort **after** the latest existing `20260612050000_niche_templates` (file it `20260612060000_consent` or later — verify with a fresh-DB `migrate deploy`). The `consent_record` append-only block from `prisma/migrations-extra/append_only.sql` is **pasted into the generated migration's tail** so `prisma migrate deploy` reproduces the trigger binding in CI/prod (the 009/010 tail-paste precedent — there is no `migrate:extra` script). The shipped `append_only.sql` statement is **never edited** (it is already authored + `to_regclass`-guarded). |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for every request envelope (admin author/version/retire, participant accept/decline/withdraw, erasure request); the participant plane verifies the 002 session token **in-handler**; `@ApiProperty({ type })` explicit (tsx/esbuild emit no decorator metadata — repo gotcha). The `ConsentEvaluator` is defensively default-deny on any ambiguity. |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r build` + sequential `pnpm -r --workspace-concurrency=1 test` + `@repo/api-client generate` all green before merge. `$env:DATABASE_URL` points at the dev DB for DB-hitting tests. |
| **XIX — Generated clients only** | PASS | web (pre-join dialog + withdraw) and admin (policy editor/versioning + auditor acceptances) call `@repo/api-client` exclusively; no bespoke fetch layer or hand-written request/response types. The api-client is regenerated + committed after the controllers/DTOs land (the backend → regen → frontend order). |
| **XX — Frontend testing & contract-driven mocks** | PASS | The web pre-join consent dialog + withdraw action and the admin policy editor + auditor acceptances view have Vitest + RTL tests; HTTP is MSW-mocked from the OpenAPI contract (single layer); frontend work can start against MSW before endpoints are wired. The dialog's **accessibility** (non-dismissable-until-acknowledged, keyboard-navigable, required state **not by color alone**, screen-reader operable) and **i18n** (en+hi) are asserted, as is the editor's typed-error surfacing + auditor read-only. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — the join-time consent dialog is
**non-dismissable until an affirmative acknowledgment**, focus-trapped, keyboard-operable,
required state uses a **non-color cue** (icon + text) and is announced to assistive tech
(FR-026/SC-011). i18n — all consent strings (policy names/descriptions, notice bodies,
acknowledgment labels, the "consent required to join" held message, accept/decline/
withdraw labels, the typed-error copy) are en+hi keys; org-authored bodies render from the
API per locale (FR-004/FR-025). Default-deny — the join gate and all three per-action
seams resolve **ambiguity to BLOCKED + an audit event**; managing policies is Owner/Admin
only; every refusal is audited.

**No Complexity Tracking entries** — the design introduces no NEW constitution
deviation. The three gate ports + the `AuditRecorder` are consumed **unchanged** (bindings
repointed + catalog widened); the join seam is **additive** (the 008 precedent);
persistence is **additive**; the append-only enforcement is 009's already-authored
trigger (no new SQL authored, only re-applied in the migration tail); every external
dependency (retention/erasure) is behind a port with a safe default; the audit store is
the already-hardened 009 backbone (the 001 exception is discharged).

## Deferred dependencies (build-order seams)

This feature is number 012; capabilities owned by **higher-numbered** or sibling features
are consumed via ports/seams with safe defaults and recorded here. The strict numeric
build order (001→019) is respected — nothing a later feature owns is built here. Where
this feature **owns** a capability earlier features stubbed, the stub is **replaced**
(below, each with a test proving the flow).

**Consumed seams — depend on a port / the existing interface; safe default; no live build tonight:**

| Seam | Owner | This feature's safe default now | Hardened when owner lands |
|---|---|---|---|
| **Retention value + legal hold + the deletion/erasure *execution*** | **014 / 010** | A `RETENTION_ERASURE_PORT` seam bound to `RecordOnlyErasureAdapter` (records the erasure request + `consent.erasure_requested`, executes **nothing**). Withdrawal invalidates consent going forward but **never force-deletes** an artifact. | 014/010 repoint the seam to the real deletion executor; the erasure request the consent feature records + routes is then actioned server-authoritatively + audited. |
| **Lobby / waiting-room / admission mechanics** | **003 (already built)** | The consent feature **supplies the join verdict** (`JOIN_CONSENT_GATE_PORT` on 004's `mintToken`); a declined/un-consented person **stays held** in 003's existing lobby state — the consent feature does **not** admit/deny on any non-consent ground or re-implement the waiting room. | Already live — the lobby holds; consent gates the connection at the media-credential step. |
| **Required-step state machine + the satisfy surface** | **011 (already built)** | The `TemplateConsentGateAdapter` supplies the **real CONSENT verdict** behind the **unchanged** `TEMPLATE_CONSENT_GATE_PORT`; 011's `RequiredStepsService` owns the `MeetingRequiredStep` state + the `template.required_step_*` events. The consent feature does **not** own the step state or the satisfy endpoint. | Already live — 011 consumes the real verdict; the consent feature authors no required-step state. |
| **Recording indicator / lifecycle + the file model** | **008 / 010 (already built)** | The `RecordingConsentGateAdapter` / `FileConsentGateAdapter` supply the **real verdict** behind the **unchanged** `CONSENT_GATE_PORT`s; 008 keeps the indicator + consent-prompt invariants, 010 keeps the file model + `consentGateOutcome`. The consent feature reshapes neither. | Already live — both consume the real verdict; the consent feature authors no recording/file state. |
| **Audit hash chain / append-only trigger *mechanism* / evidence-pack *assembly*** | **009 (already built)** | This feature **emits** `consent.*` through the unchanged `AuditRecorder` (the live hash-chained store), **creates** the `consent_record` table 009's trigger binds to, and **populates** the pack's `consent` seam (`composeConsent` mirroring `composeFileAccess`). It does **not** own the chain/trigger function/verify/pack composition. | Already live — `consent.*` events are hash-chained the moment they emit; the trigger binds the moment the table exists; the pack is complete for consent. |
| **Identity / role / guest model + tenant scoping** | **001 (already built)** | Consumed: the member/role model (`OrgRole`), the anonymous-guest identity used to attribute a one-time visitor's consent, and tenant isolation. The `ConsentRecord` references guest by **id only** (the pseudonymous-ref convention) so the record survives `guestIdentity.erasedAt` as evidence. | Already live — unchanged here. |

**Owned capabilities this feature provides (replaces earlier-feature stubs / completes 009's seams, each with a test proving the flow):**

- **008 `CONSENT_GATE_PORT` (`AllowAfterNoticeConsentGateAdapter` →
  `RecordingConsentGateAdapter`).** Recording-start reflects real per-participant
  versioned consent; the interface + 008's model are unchanged; the no-policy path returns
  `ALLOWED` + the notice key; 008's indicator/consent invariants hold (proven:
  `us5-recording-consent-gate.port.spec.ts`, SC-009).
- **010 `CONSENT_GATE_PORT` (`PermissiveConsentGateAdapter` → `FileConsentGateAdapter`).**
  A consent-gated exchange is BLOCKED when unaccepted and recorded in
  `File.consentGateOutcome`; the file model is unchanged; no-policy → ALLOWED (proven:
  `us5-file-consent-gate.port.spec.ts`, SC-009).
- **011 `TEMPLATE_CONSENT_GATE_PORT` (`AllowAfterNoticeTemplateConsentGateAdapter` →
  `TemplateConsentGateAdapter`).** A CONSENT required step is SATISFIED only on a genuine
  acceptance, BLOCKED otherwise (feeding 011's `required_step_*` events); no-policy/
  no-CONSENT-step → ALLOWED (proven: `us5-template-consent-gate.port.spec.ts`, SC-009).
- **004 `JOIN_CONSENT_GATE_PORT` (ADDITIVE — `AllowAllJoinConsentGateAdapter` →
  `JoinConsentGateAdapter`).** `mintToken` denies a media credential (`403
  CONSENT_REQUIRED`, records `consent.join_denied`) for an un-consented identity; the
  media model + response shape are unchanged; no-policy → ALLOWED (proven:
  `us1-consent-join-gate.spec.ts` + the safe-default `join-consent-gate.port.spec.ts`,
  SC-001).
- **009 seams completed**: the `consent_record` table is **created** (009's
  `to_regclass`-guarded append-only trigger binds automatically — proven by the
  tamper-attempt `consent-immutability.spec.ts`, SC-005), and the evidence-pack
  `consent: []` seam is **populated** (`composeConsent` — proven by
  `us3-consent-evidence.spec.ts`, SC-006).
- **012 owns consent** — policies, the immutable versioned acceptance log, the join gate,
  decline/withdrawal, and the real verdicts behind the four ports. The hash chain that
  protects the `consent.*` events is 009's; this feature provides the events + the
  append-only table the chain/trigger protect.

The migration `20260612060000_consent` sorts after `20260612050000_niche_templates`.

## Project Structure

### Documentation (this feature)

```text
specs/012-consent/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (C1–C6 clarify-focus + R1–R12 integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: ConsentPolicy, ConsentPolicyVersion, ConsentRecord, 2 enums, relations, indexes, scoping, the CONSENT_ACTIONS catalog, the derived gate query
├── quickstart.md        # Phase 1 — how to exercise + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint + port-adapter contracts
│   ├── README.md
│   ├── policies-admin.md      # author/list/get/version/retire (/orgs/:orgId/consent-policies) — @OrgScoped + consent:read|consent:manage
│   ├── consent-join.md        # participant: fetch required notices + accept/decline; the server-authoritative JOIN gate (/session/:meetingId/consent + 004 mintToken seam)
│   ├── consent-withdrawal.md  # withdraw (subject or Admin-on-behalf) + record an erasure request (routed to the 014/010 seam)
│   ├── evidence.md            # auditor: acceptances by version (view/export) + the populated 009 evidence-pack consent seam
│   ├── port-adapters.md       # the three real gate adapters (recording 008 / files 010 / templates 011) + the additive join gate (media 004) — interfaces UNCHANGED
│   └── errors.md              # typed error codes incl. 403/404/409/422 semantics
├── checklists/
│   └── requirements.md  # (existing) spec quality checklist
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── consent/                                    # NEW module — a sibling of recording/, files/, templates/
│   ├── consent.module.ts                       # NEW — imports AuthModule, RbacModule, AuditModule; registers the admin + participant controllers + services + the single ConsentEvaluator + the FOUR real adapters + the RETENTION_ERASURE_PORT safe default; EXPORTS the four adapters so the consuming modules repoint to them
│   ├── consent-evaluator.service.ts            # NEW — the ONE source of truth: (org, subjectKey, requiredPolicyKeys) → per-policy standing (ACCEPTED/REQUIRED) + allSatisfied; raw org-scoped PrismaClient; default-deny on ambiguity (data-model §8)
│   ├── consent-admin.controller.ts             # NEW — @OrgScoped staff: author/list/get/version/retire + acceptances view/export + on-behalf withdrawal + erasure request (/orgs/:orgId/consent-policies*, /orgs/:orgId/consent-erasure-requests)
│   ├── consent-admin.service.ts                # NEW — policy CRUD/version/retire (TenantPrismaService), monotonicity + ≥1-localization on write, acceptances read+export, Admin-on-behalf withdrawal; audit (consent.policy_published/version_published/policy_retired/withdrawn/erasure_requested)
│   ├── consent-session.controller.ts           # NEW — @Public() token-verified: GET /required, POST /accept, POST /decline, POST /withdraw (/session/:meetingId/consent*)
│   ├── consent-session.service.ts              # NEW — getRequired (ConsentEvaluator + localized body), accept (immutable ACCEPT for the currently-effective version; stale id → 409), decline (immutable DECLINE; held), self-service withdraw; audit (consent.accepted/declined/withdrawn)
│   ├── join-consent-gate.adapter.ts            # NEW — the REAL JoinConsentGatePort (repoints 004's AllowAllJoinConsentGateAdapter): computes from ConsentEvaluator; host-token ALLOWED unless a policy scopes to the host
│   ├── recording-consent-gate.adapter.ts       # NEW — the REAL recording ConsentGatePort (replaces 008's AllowAfterNoticeConsentGateAdapter): ALLOWED only when every applicable connected non-host participant accepted the latest effective version
│   ├── file-consent-gate.adapter.ts            # NEW — the REAL files ConsentGatePort (replaces 010's PermissiveConsentGateAdapter): BLOCKED when the required file-consent policy is unaccepted; verdict stored in File.consentGateOutcome (010 unchanged)
│   ├── template-consent-gate.adapter.ts        # NEW — the REAL TemplateConsentGatePort (replaces 011's AllowAfterNoticeTemplateConsentGateAdapter): ALLOWED only on a genuine acceptance; PII-free source label
│   ├── retention-erasure.port.ts               # NEW — the 014/010-seam RetentionErasurePort + RETENTION_ERASURE_PORT symbol + safe-default RecordOnlyErasureAdapter (records the request, executes nothing)
│   └── dto/                                     # NEW — class-validator + explicit @ApiProperty DTOs (the tsx/esbuild no-metadata gotcha)
│       ├── consent-policy.dto.ts               #   admin: CreateConsentPolicyDto (+ nested v1), PublishConsentVersionDto, ConsentPolicySummary/List/DetailDto
│       ├── consent-decision.dto.ts             #   participant: RequiredConsentDto (+ item), AcceptConsentDto, DeclineConsentDto, ConsentDecisionResultDto
│       ├── consent-withdrawal.dto.ts           #   WithdrawConsentDto, AdminWithdrawConsentDto, ConsentErasureRequestDto, ErasureRequestResultDto
│       └── consent-evidence.dto.ts             #   ConsentAcceptanceListDto (+ item with subject/actor redaction shape)
├── media/
│   ├── join-consent-gate.port.ts               # NEW (additive, owned-by-004 seam authored here) — JoinConsentGatePort + JOIN_CONSENT_GATE_PORT + safe-default AllowAllJoinConsentGateAdapter
│   ├── media.module.ts                         # EDIT (binding repoint only) — bind JOIN_CONSENT_GATE_PORT default; ConsentModule repoints to useExisting JoinConsentGateAdapter (import ConsentModule)
│   └── media.service.ts                        # EDIT (additive, the ONLY change to 004) — inject JOIN_CONSENT_GATE_PORT; after requireAdmitted in mintToken, evaluateForJoin → BLOCKED raises 403 CONSENT_REQUIRED + records consent.join_denied before any credential mint; response shape UNCHANGED
├── recording/
│   └── recording.module.ts                     # EDIT (binding repoint only) — rebind CONSENT_GATE_PORT to RecordingConsentGateAdapter (import ConsentModule; retain the safe default); recording.service.ts UNCHANGED
├── files/
│   └── files.module.ts                         # EDIT (binding repoint only) — rebind CONSENT_GATE_PORT to FileConsentGateAdapter (import ConsentModule; retain the safe default); files.service.ts UNCHANGED
├── templates/
│   └── templates.module.ts                     # EDIT (binding repoint only) — rebind TEMPLATE_CONSENT_GATE_PORT to TemplateConsentGateAdapter (import ConsentModule; ConsentModule does NOT import TemplatesModule for this port — adapter reads via raw client; forwardRef only if an unavoidable edge appears); required-steps.service.ts UNCHANGED
├── audit/
│   ├── consent-events.ts                       # NEW — typed consent audit-event constructors (mirror template-events.ts) — facts/ids/labels only, never the notice body
│   ├── audit-recorder.service.ts               # EDIT — widen KNOWN_ACTIONS with ...CONSENT_ACTIONS
│   └── evidence-pack.service.ts                # EDIT — implement composeConsent(meetingRef) (mirror composeFileAccess); replace the `consent: []` seam (line ~89) with the real rows; pack shape UNCHANGED
├── common/error-codes.ts                       # EDIT — add CONSENT_REQUIRED (403), CONSENT_POLICY_NOT_FOUND (404), CONSENT_VERSION_CONFLICT (409), CONSENT_DECISION_NOT_APPLICABLE (409); CONSENT_NOT_SATISFIED already exists (reused by 008's real gate)
└── app.module.ts                               # EDIT — register ConsentModule

apps/api/test/                                  # NEW black-box specs (see quickstart.md for the matrix)
├── consent-evaluator.spec.ts                       ├── us1-consent-join-gate.spec.ts
├── us1-consent-accept-decline.spec.ts              ├── us1-consent-decision-audit.spec.ts
├── join-consent-gate.port.spec.ts                  ├── us2-consent-version-bump.spec.ts
├── consent-admin-authz.spec.ts                     ├── us3-consent-evidence.spec.ts
├── consent-immutability.spec.ts                    ├── consent-tenant-isolation.spec.ts
├── us5-recording-consent-gate.port.spec.ts         ├── us5-file-consent-gate.port.spec.ts
├── us5-template-consent-gate.port.spec.ts          ├── us4-consent-withdrawal.spec.ts
├── us4-consent-in-session-effect.spec.ts           ├── us4-consent-erasure-request.spec.ts
├── consent-audit-coverage.spec.ts                  ├── consent-edge-cases.spec.ts
└── (RECONCILE) consent-record-template.spec.ts     # 009's simulated-table test — updated so it no longer DROP/clobbers the now-real consent_record table

packages/database/prisma/
└── schema.prisma                               # EXTEND — additive: ConsentPolicy, ConsentPolicyVersion, ConsentRecord (@@map("consent_record")) + 2 enums; back-relations on Organization (no Meeting/GuestIdentity/Account back-relation — id-only refs)
packages/database/prisma/migrations/
└── 20260612060000_consent/migration.sql        # NEW — additive migration (sorts AFTER 20260612050000_niche_templates) + the consent_record append-only block pasted into the tail (append_only.sql block; no migrate:extra script exists)
packages/database/prisma/migrations-extra/
└── append_only.sql                             # UNCHANGED — already authored by 009 (the consent_record to_regclass-guarded trigger template binds once the table exists); never edited here

packages/database/src/
├── tenant.ts                                   # EXTEND — add 'ConsentPolicy', 'ConsentPolicyVersion', 'ConsentRecord' to TENANT_OWNED_MODELS
└── index.ts                                    # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                                    # EXTEND — add CONSENT_ACTIONS catalog + ConsentAction union member on AuditEventInput['action'] (the unchanged AuditRecorder interface)
├── rbac.ts                                     # EXTEND — add 'consent:read' (Owner/Admin/Auditor, non-mutating) + 'consent:manage' (Owner/Admin, mutating + privileged/MFA-gated)
└── index.ts                                    # EXTEND — re-export CONSENT_ACTIONS/ConsentAction (+ the new permissions ride PERMISSIONS)

packages/api-client/src/schema.ts              # REGENERATE + commit (openapi-typescript) — after the controllers/DTOs land

apps/web/src/
├── pages/session/
│   ├── consent-dialog.tsx                      # NEW — the pre-join consent dialog (the required-steps-checklist.tsx precedent): non-dismissable until acknowledged, focus-trapped, keyboard-navigable, screen-reader operable, required state not by color alone (WCAG 2.2 AA); renders the localized body
│   ├── consent-dialog.test.tsx                 # NEW — RTL + MSW: non-dismissable, accept posts + proceeds, decline shows held outcome, a11y + i18n (en+hi), the 403 CONSENT_REQUIRED handler case (SC-011)
│   ├── consent-withdraw.test.tsx               # NEW — RTL + MSW: the in-session withdraw action posts + reflects the withdrawn state; i18n
│   └── (mount) prejoin.tsx / lobby/waiting.tsx # EDIT — show the dialog when useRequiredConsent reports allSatisfied:false before requesting a media token; map 403 CONSENT_REQUIRED to re-open the dialog (the gate is the backstop); add the in-session "withdraw consent" affordance
├── hooks/
│   └── use-consent.ts                          # NEW — TanStack Query: useRequiredConsent + useAcceptConsent / useDeclineConsent / useWithdrawConsent (@repo/api-client ONLY)
└── locales/{en,hi}.ts                          # EXTEND — consent.* keys (notice title/body fallback, acknowledgment label, the "consent required to join" held message, accept/decline/withdraw labels, typed-error copy)

apps/admin/src/
├── pages/consent/                              # NEW — the policy editor + versioning + auditor acceptances (Owner/Admin manage; Auditor read-only)
│   ├── index.tsx                               # NEW — the org catalog with latest/currently-effective version columns
│   ├── editor.tsx                              # NEW — RHF + Zod (mirror pages/templates/editor.tsx): author a policy; publish a new version (monotonic + effectiveFrom); retire
│   ├── acceptances.tsx                         # NEW — a table of records by version (subject, exact version, decision badge, actor, timestamp) + export; read-only for the Auditor
│   ├── consent.test.tsx                        # NEW — RTL + MSW: author → publish v2 → retire; 409 CONSENT_VERSION_CONFLICT surfaced; i18n; an Auditor sees read-only
│   └── acceptances.test.tsx                    # NEW — RTL + MSW: rows render subject/version/decision/timestamp; v1-accept vs v2-accept distinguishable; export triggers; Auditor sees no mutation affordances
├── hooks/
│   └── use-consent-policies.ts                 # NEW — TanStack Query: list/get/create/publish-version/retire + acceptances (@repo/api-client ONLY)
└── locales/{en,hi}.ts                          # EXTEND — admin consent.* keys (policy editor labels, version/effectiveFrom fields, retire, acceptances table headers, decision badges, export)
```

**Structure Decision**: Web application in the existing pnpm monorepo. Consent is a
**new `apps/api/src/consent/` module**, a **sibling** of the 008 `RecordingModule`, the
010 `FilesModule`, and the 011 `TemplatesModule`. It imports
`AuthModule`/`RbacModule`/`AuditModule` for the `TokenService` (the public
token-in-handler path), the `@OrgScoped` + `TenantPrismaService` admin surface, and the
live 009 `AuditRecorder`, and **exports the four real adapters** so the four consuming
modules (`RecordingModule`, `FilesModule`, `TemplatesModule`, `MediaModule`) each **import
`ConsentModule` and repoint** their port `useClass`→`useExisting` binding — the exact
`FILE_LINK_PORT` precedent (binding changes; the interface + the consumer's service code
are unchanged). The join seam on 004 is **additive** (a new port + one `mintToken` call +
a safe-default adapter — the pattern 008 used for `REQUIRED_STEP_GATE_PORT`). The two-tier
control surface mirrors the prior features: the admin policy plane (author/version/retire/
acceptances/on-behalf-withdrawal/erasure) is `@OrgScoped` + `@RequirePermission`, and the
participant session plane (required/accept/decline/withdraw) is `@Public()` with the 002
token verified in-handler. All four gate adapters compute from the **single
`ConsentEvaluator`** over the same version-pinned `ConsentRecord` rows. The frontend adds a
pre-join dialog + withdraw action to `apps/web` and a new `apps/admin/src/pages/consent/`
policy editor + auditor acceptances view alongside the existing
`templates`/`recordings`/`files`/`settings` pages.

> **Watch for circular imports**: `RecordingModule`/`FilesModule`/`TemplatesModule`/
> `MediaModule` importing `ConsentModule` while `ConsentModule` imports
> `AuthModule`/`RbacModule`/`AuditModule` (effectively leaf/Global w.r.t. the consumers)
> is acyclic. `ConsentModule` imports **none** of the four consumers (it only exports
> adapters they consume), so no cycle is introduced. The four gate adapters + the
> `ConsentEvaluator` read consent/meeting state via the **raw global `PrismaClient`** (the
> 004/006/008/010/011 split — the same way `TemplateRequiredStepGateAdapter` and
> `RecordingStateReader` avoid cycles), so no request-scoped tenant client is needed on the
> public/meeting-keyed paths. If an unavoidable edge appears (e.g. `ConsentModule` needing
> `RequiredStepsService` for the recording-stop notification path), use `forwardRef` (the
> 004↔008 precedent).

## Phase 0 — Outline & Research

See [research.md](./research.md). It resolves every `/speckit.clarify` focus item (C1
decline behavior — block entry / hold in lobby; C2 granularity — policy-based at the join
gate composing with the per-action gates, one version-pinned record model; C3
guardian/third-party — modeled now, first-party enforced at MVP, full flow V1/V2; C4
withdrawal mid-session — immutable, invalidates going forward, stops not-yet-taken
actions, notifies the host, no retroactive erasure, erasure routed to 014/010) and the
feature-specific standing-decision questions (C5 effective-version semantics —
currently-effective governs, version-pinned, future-dated draft does not invalidate; C6
ownership boundary — owns consent + the real verdicts behind the unchanged interfaces +
the 009 table/pack seams, consumes 003/008/009/010/011/001) plus the integration patterns
(R1 the new sibling module; R2 the three drop-in gate replacements; R3 the additive JOIN
gate on 004 `mintToken`; R4 the versioned-policy + append-only-record persistence + the
`@@map("consent_record")` constraint; R5 the `CONSENT_ACTIONS` catalog + typed
constructors; R6 the evidence-pack consent seam population; R7 the RBAC additions; R8 the
web dialog + admin editor; R9 the withdrawal/erasure routing seam; R10 idempotency + the
"latest decision governs" rule; R11 the typed error codes; R12 the test strategy). Each
entry is Decision / Rationale / Alternatives considered. **No `NEEDS CLARIFICATION`
remain.**

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `ConsentPolicy` (org-scoped, opaque id + stable `key`, `vertical`
  reusing `TemplateVertical`, optional `audienceRole` reusing `OrgRole`, `status`
  ACTIVE→RETIRED, attribution), `ConsentPolicyVersion` (immutable published version —
  monotonic `version`, `effectiveFrom`, localized `bodyI18nKey`/`bodyByLocale`,
  `acknowledgmentLabelI18nKey`), `ConsentRecord` (append-only decision log — subject
  member/guest, exact policy+version, decision, acting party distinct from subject,
  relationship/basis, meeting/occurrence context, correlationId — `@@map("consent_record")`
  so 009's trigger binds), the two enums `ConsentDecision`/`ConsentPolicyStatus`, the
  additive `Organization` back-relations (id-only refs to guest/meeting/occurrence — no
  reshape), the `CONSENT_ACTIONS` audit catalog, the `TENANT_OWNED_MODELS` additions, and
  the **derived gate query** (required-policy set → currently-effective version → latest
  decision → `ALLOWED` iff every required policy satisfied; ambiguity → BLOCKED) — the
  single `ConsentEvaluator`.
- **contracts/** — the admin policy plane (author/list/get/version/retire +
  acceptances view/export + on-behalf withdrawal + erasure request), the participant
  session plane (required/accept/decline/withdraw + the server-authoritative JOIN gate on
  004's `mintToken`), the three real gate-adapter contracts + the additive join gate (the
  drop-in for 008/010/011/004 — interfaces UNCHANGED), the evidence surfaces + the
  populated 009 pack consent seam, and the typed error codes incl. **403** (default-deny
  consent / non-Admin manage / Auditor mutation / bad token), **404** (not-found /
  cross-tenant), **409** (version conflict / not-applicable transition), **422** (malformed
  policy body) semantics.
- **quickstart.md** — env/migration/contract-regen/gate commands + the seed + the full
  local exercise + the test matrix (the negative/critical paths — join-gate
  deny/accept/decline/no-policy, version-bump invalidation, the tamper-attempt
  immutability, the three drop-ins + the join seam, withdrawal + in-session effects +
  erasure routing, evidence/pack/Auditor-read-only/tenant-isolation, audit coverage).
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at this
  plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` derived a dependency-ordered `tasks.md`. Per the feature's tasks note —
**if recording (008) is in MVP, ship the consent-gate slice in MVP too** (it is — 008
shipped), so the consent gate is MVP, not a banner — the ordering is: shared extensions
(`CONSENT_ACTIONS`, `consent:read`/`consent:manage`, the typed error codes) → the additive
Prisma migration (`ConsentPolicy`/`ConsentPolicyVersion`/`ConsentRecord` + 2 enums + the
`Organization` back-relations + the `@@map("consent_record")`) with the append-only block
pasted into the migration tail + `TENANT_OWNED_MODELS` + client regen → the typed
`consent-events.ts` + widen `KNOWN_ACTIONS` → the **single `ConsentEvaluator`** (the
source of truth, **with its unit test first**) → **US1** the participant
required/accept/decline surface + the **additive JOIN gate on 004** (**MVP, critical-path,
with the deny/accept/decline/no-policy + audit + immutability negatives**) + the web
non-dismissable dialog → **US2** the admin policy plane (author/version/retire) +
version-aware re-collection (**MVP, with the v1-no-longer-satisfies-v2 + version-pinned +
future-dated-draft + monotonicity-conflict + Auditor-read-only negatives**) + the admin
editor → **US3** the evidence acceptances view/export + the **009 pack consent seam**
(`composeConsent`) + the **tamper-attempt immutability** (reconciling 009's simulated-table
test) + **tenant isolation** (**MVP, critical-path**) + the auditor acceptances view →
**US5** the **three real gate replacements** (`Recording`/`File`/`TemplateConsentGateAdapter`)
+ the **three binding repoints** + the **three drop-in contract tests** (**MVP,
critical-path, SC-009, with no-policy-safe-default + consumer-invariants intact**) →
**US4** withdrawal (self-service + Admin-on-behalf) + the in-session effects via the US5
gates + the **erasure-request seam** routed to a safe-default no-op (**V1, with the
immutable-record / prior-accept-retained / future-join-blocked / in-session-new-recording-
denied / host-notified / erasure-recorded-not-executed negatives**) + the web withdraw
action → contract regen (backend → api-client → frontend) → polish (audit-coverage,
edge-cases, the **consuming-feature regression** through the real adapters, the SC-012
extensibility assertion) + gates. **Mark the join gate + the three drop-in replacements +
the tamper-attempt immutability + tenant isolation + the withdrawal in-session effects as
critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items C1–C6 + R1–R12 resolved; no NEEDS CLARIFICATION remain)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design (no new exceptions; the 001 Article XIV audit-store exception is discharged by 009); re-checked post-design below
- [x] Phase 2 — tasks.md (created by /speckit-tasks)
- [ ] Implementation — backend (ConsentModule + the single ConsentEvaluator + the four real adapters + the join gate + withdrawal/erasure seam + the 009 pack seam population), web (pre-join dialog + withdraw), admin (policy editor + versioning + auditor acceptances); the three gate bindings repointed (008/010/011) + the additive join seam on 004; `ConsentModule` registered in `app.module.ts`; the `consent_record` table created + 009's append-only trigger bound; tele-therapy seeded; contract regenerated; gates green

**Post-Design Constitution Re-Check: PASS.** The design introduces no new violation:
consent is a **new sibling module** (no fork of an existing one — Articles V/VII); the
**three gate ports + the `AuditRecorder` are consumed UNCHANGED** and the join seam is
**additive** — only bindings are repointed and the audit catalog is widened (Article XI);
persistence is **additive** (Article XVI), with `ConsentRecord` made **DB-immutable** by
009's already-authored append-only trigger (no new SQL authored — the table is created and
the existing block re-applied in the migration tail) and the published version's body
immutable by a service invariant + a snapshot test; managing policies is **Owner/Admin
only + MFA-gated**, the Auditor is **read-only**, the subject acts for themselves, and the
join gate **default-denies** unmet/ambiguous consent + logs it (Articles I/VI); every
consent surface is **tenant-scoped** at the data-access layer (Article VII); consent is
**explicit/versioned/timestamped/re-collected/append-only** (Article VIII); withdrawal +
erasure-request are recorded and erasure execution is a **consumed seam with a safe
default** (Articles IV/IX/X — the consent feature never force-deletes); every decision +
supersession + default-deny is **hash-chained** through the live 009 backbone with
facts-only payloads (Articles XIII/XIV); tests cover every SC including the negative
join/version/immutability/drop-in/withdrawal/isolation paths (Article XV). No `any`, all
boundaries validated (Article XVII). Complexity Tracking remains empty.

## Complexity Tracking

> No Constitution violations — this section is intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| (none) | — | — |
