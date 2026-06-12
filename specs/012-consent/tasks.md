---
description: "Dependency-ordered tasks for feature 012 — Consent, notices & acknowledgments"
---

# Tasks: Consent, Notices & Acknowledgments (012)

**Input**: Design documents in `specs/012-consent/` — [plan.md](./plan.md) (the tech
mapping + Constitution Check + Project Structure), [spec.md](./spec.md),
[research.md](./research.md) (R1–R12), [data-model.md](./data-model.md),
[contracts/](./contracts/README.md), [quickstart.md](./quickstart.md) — all read and
reconciled here.

**Tests**: MANDATORY (constitution Article XV — consent is the compliance spine; the
negative / immutability / tenant-isolation / drop-in paths are the proof). Every
acceptance scenario (US1-AS1…US5-AS5) and every Success Criterion (SC-001…SC-012) has an
explicit test task.

**Branch**: `012-consent` · **Stack**: pnpm monorepo — `apps/api` (NestJS 11 ESM),
`apps/web` + `apps/admin` (React 19 / Vite, RHF+Zod, TanStack Query v5, react-i18next,
MSW), `packages/database` (Prisma 7 + `@prisma/adapter-pg`), `packages/api-client`
(generated openapi-typescript + openapi-fetch, committed), `packages/shared`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: may run in parallel — different files, no dependency on another unstarted task.
- **[Story]**: US1–US5 (or FOUND / POLISH) — maps the task to a user story for traceability.
- Every path is **absolute-from-repo-root** and exact.

## This feature OWNS consent (build-order obligations — verify each lands)

1. **Creates the `consent_record` table** → feature 009's already-authored,
   `to_regclass`-guarded BEFORE-UPDATE/DELETE trigger template
   (`packages/database/prisma/migrations-extra/append_only.sql` lines 48–63) **binds
   automatically**. (T009/T010/T053)
2. **Replaces three safe-default `ConsentGatePort` adapters** left by 008 (recording),
   010 (files), 011 (templates) with **real** verdicts behind the **unchanged**
   interfaces; **adds** the 004 join-gate seam. (US5: T040–T048)
3. **Populates feature 009's evidence-pack consent seam** (`composeConsent`,
   `consent: []` → real rows). (US3: T038)
4. **Emits** every consent decision + supersession through 009's **unchanged**
   `AuditRecorder`. (T013/T014, US-coverage T037/T052)

> **Deferred dependency (higher-numbered feature, build-order rule)**: erasure
> *execution* is owned by retention/scheduling (014/010). This feature records the
> erasure **request** and routes it to a `RETENTION_ERASURE_PORT` seam bound to a
> safe-default no-op (`RecordOnlyErasureAdapter`). It NEVER force-deletes. (T034/T035)

---

## Phase 1: Setup (shared scaffolding)

**Purpose**: create the empty module + the cross-cutting catalog stubs everything imports.
No behavior yet.

- [X] **T001** Create the `apps/api/src/consent/` module directory and an empty
  `apps/api/src/consent/consent.module.ts` (`@Module({})` importing `AuthModule`,
  `RbacModule`, `AuditModule` — the 008/010/011 sibling-module precedent, research R1).
  Register it in `apps/api/src/app.module.ts` imports. No providers/controllers yet
  (added incrementally per story). Typecheck must pass (empty module is valid).
- [X] **T002** Confirm the dev DB is reachable and `DATABASE_URL` is set
  (`postgresql://videomeet:videomeet@localhost:5434/videomeet`) per
  [quickstart.md](./quickstart.md) §0 — prerequisite for every DB-hitting task/test
  (env-only; no code).

**Checkpoint**: `pnpm --filter @repo/api typecheck` green with the empty module wired.

---

## Phase 2: Foundational (BLOCKING — no user story may start until this is done)

**Purpose**: the schema, the append-only binding, the tenant/RBAC/audit catalog
extensions, the typed error codes, and the **single `ConsentEvaluator`** + shared i18n
keys that every story builds on.

**⚠️ CRITICAL**: US1–US5 all depend on the data model (T003–T010), the `ConsentEvaluator`
(T016), and the catalog/RBAC/error additions (T011–T015).

### Data model (data-model.md §1–§6) — Prisma schema + migration

- [X] **T003** [P] Add the two additive enums `ConsentDecision` (ACCEPT|DECLINE|WITHDRAW)
  and `ConsentPolicyStatus` (ACTIVE|RETIRED) to
  `packages/database/prisma/schema.prisma` (data-model §1). Reuse — do NOT redefine —
  `TemplateVertical` (line ~1904) and `AuditActorType`.
- [X] **T004** Add `model ConsentPolicy` to `packages/database/prisma/schema.prisma`
  (data-model §2): `id` opaque uuid, `organizationId`, `key`, `vertical`,
  `audienceRole OrgRole?`, `name`, `description?`, `status`, `createdByAccountId`,
  timestamps, `@@unique([organizationId, key])` + the two indexes; PascalCase table name
  (NO `@@map`). Depends on T003.
- [X] **T005** Add `model ConsentPolicyVersion` to the schema (data-model §3): `id`,
  `organizationId`, `policyId`, `version Int`, `effectiveFrom`, `bodyI18nKey`,
  `bodyByLocale Json?`, `acknowledgmentLabelI18nKey`, `publishedByAccountId`, `createdAt`,
  `@@unique([policyId, version])` + indexes; `onDelete: Cascade` on the policy relation.
  PascalCase (NO `@@map`). Depends on T004.
- [X] **T006** Add `model ConsentRecord` to the schema (data-model §4) — the
  append-only log: `id`, `organizationId`, `policyId`, `policyVersionId`, `decision`,
  the subject fields (`subjectType`, `subjectAccountId?`, `subjectGuestId?`, `subjectKey`),
  the acting-party fields (`actorType`, `actorAccountId?`, `actorGuestId?`,
  `onBehalfBasis?`, `relationship?`), `meetingId?`, `occurrenceId?`, `correlationId`,
  `createdAt`, the three indexes, and **`@@map("consent_record")`** (CRITICAL — must match
  009's unquoted trigger identifier, research R4). Depends on T005.
- [X] **T007** [P] Add the three feature-012 back-relations
  (`consentPolicies`, `consentPolicyVersions`, `consentRecords`) to `model Organization`
  (line ~158) in the schema (data-model §5). NO back-relations on `Meeting`/`GuestIdentity`/
  `Account` (id-only refs — the pseudonymous-ref convention). Depends on T004–T006.
- [X] **T008** Add `'ConsentPolicy'`, `'ConsentPolicyVersion'`, `'ConsentRecord'` to
  `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (data-model §6, research R7) —
  the admin/evidence surfaces auto-scope; the public gates use the raw org-scoped client.
- [X] **T009** Generate the migration:
  `pnpm --filter @repo/database migrate:dev -- --name consent` → produces
  `packages/database/prisma/migrations/20260612060000_consent/` (the prefix MUST sort
  **after** `20260612050000_niche_templates`, data-model §4 "Migration ordering"). Then
  **paste** the `consent_record` append-only block (append_only.sql lines 48–63) into that
  migration's `migration.sql` **tail** so `prisma migrate deploy` reproduces the trigger
  binding in CI/prod (the 009/010 tail-paste precedent — there is NO `migrate:extra`
  script). Depends on T003–T008.
- [X] **T010** Run `pnpm --filter @repo/database generate` and verify the generated client
  exposes `consentPolicy` / `consentPolicyVersion` / `consentRecord`. Sanity-check the
  trigger bound by attempting a raw `UPDATE consent_record …` → expect the
  `append-only` exception (the manual quickstart §1 check). Depends on T009.

### Cross-cutting catalogs, RBAC, errors (research R5/R7/R11)

- [X] **T011** [P] Add `CONSENT_ACTIONS` to `packages/shared/src/audit.ts` (mirroring the
  `TEMPLATE_ACTIONS` block, R5): `consent.policy_published`, `consent.version_published`,
  `consent.policy_retired`, `consent.accepted`, `consent.declined`, `consent.withdrawn`,
  `consent.join_denied`, `consent.erasure_requested`; export `type ConsentAction`; add
  `| ConsentAction` to the `AuditEventInput['action']` union (line ~381).
- [X] **T012** Widen the API recorder allowlist: add `...CONSENT_ACTIONS` to `KNOWN_ACTIONS`
  in `apps/api/src/audit/audit-recorder.service.ts` (import from `@repo/shared`; the
  010/011 precedent — the recorder throws "Unknown audit action" otherwise). Depends on T011.
- [X] **T013** [P] Add typed consent audit-event constructors at
  `apps/api/src/audit/consent-events.ts` (mirroring `template-events.ts`): a
  `ConsentActor` union + `actorFields` helper + one constructor per action in `CONSENT_ACTIONS`,
  carrying **facts/ids/labels only** — NEVER the notice body beyond `policyId`/`key`/
  `version` (FR-009/SC-010). Targets per data-model §7 table. Depends on T011.
- [X] **T014** [P] Add the two permissions to `packages/shared/src/rbac.ts` (mirror
  `template:read`/`template:manage` exactly, R7): `consent:read` (Owner/Admin/**Auditor**;
  NOT in `MUTATING_PERMISSIONS` — Auditor read-only invariant) and `consent:manage`
  (Owner/Admin only; in `MUTATING_PERMISSIONS` + `PRIVILEGED_PERMISSIONS` — MFA-gated).
  Add both to `PERMISSIONS`; add to the OWNER/ADMIN sets; add `consent:read` to AUDITOR.
- [X] **T015** [P] Add the typed error codes to `apps/api/src/common/error-codes.ts`
  (R11/errors.md): `CONSENT_REQUIRED` (403), `CONSENT_POLICY_NOT_FOUND` (404),
  `CONSENT_VERSION_CONFLICT` (409), `CONSENT_DECISION_NOT_APPLICABLE` (409).
  (`CONSENT_NOT_SATISFIED` already exists — reused by 008's real gate.)

### The single source of truth: `ConsentEvaluator` (data-model §8, research R2/R10)

- [X] **T016** Implement `apps/api/src/consent/consent-evaluator.service.ts` — the ONE
  service all four gates + the join gate + the required-notices read call (data-model §8):
  given `(organizationId, subjectKey, requiredPolicyKeys[])` (and `now`), it (1) resolves
  the required `ConsentPolicy` rows (`status=ACTIVE`, `audienceRole` matching or null),
  (2) finds each policy's **currently-effective** `ConsentPolicyVersion` (greatest
  `version` with `effectiveFrom <= now`; none ⇒ no requirement), (3) reads the **latest**
  `ConsentRecord` for `(org, subjectKey, that-version-id)` desc, and (4) returns per-policy
  standing (ACCEPTED / REQUIRED) + an overall `allSatisfied`. Uses the **raw global
  `PrismaClient`** scoped by org (the 004/006/008/010/011 split — no request-scoped tenant
  client, no cycle). Default-deny: any ambiguity/unknown ⇒ blocked. Provide in
  `ConsentModule`. Depends on T010, T001.
- [X] **T016a** [P] [FOUND] **Unit test** for `ConsentEvaluator` at
  `apps/api/test/consent-evaluator.spec.ts` (booted-app, DB): currently-effective selection
  (future-dated draft ignored; greatest-effective wins), version-pinned latest-record read,
  ACCEPT⇒satisfied / DECLINE|WITHDRAW|none⇒blocked, `audienceRole` filtering, no-policy⇒
  allSatisfied, ambiguity⇒blocked. Depends on T016.

### Shared i18n keys (FR-004/FR-025 — used by every UI story)

- [X] **T017** [P] Add the consent i18n key namespace to `apps/web/src/locales/en.ts` +
  `apps/web/src/locales/hi.ts` (notice title/body fallback, acknowledgment label, the
  "consent required to join" held message, accept/decline/withdraw labels, the
  `CONSENT_REQUIRED`/`CONSENT_VERSION_CONFLICT` typed-error copy). Keys only — bodies are
  org-authored content rendered from the API.
- [X] **T018** [P] Add the consent admin i18n keys to `apps/admin/src/locales/en.ts` +
  `apps/admin/src/locales/hi.ts` (policy editor labels, version/effectiveFrom fields,
  retire, acceptances table headers, decision badges, export). Keys only.

**Checkpoint**: schema migrated + client generated + trigger bound; `ConsentEvaluator`
green; catalogs/RBAC/errors/i18n in place. `pnpm --filter @repo/database generate &&
pnpm --filter @repo/api typecheck` green. **User stories may now begin.**

---

## Phase 3: User Story 1 — required consent must be accepted before joining; declining blocks entry (P1) 🎯 MVP

**Goal**: a participant arriving at a required-consent meeting is shown the notice; ACCEPT
records an immutable version-pinned record and unblocks entry; DECLINE holds them in the
lobby (not connected) and records the decline; a no-policy meeting is not gated. The
server-authoritative **join gate** is the non-bypassable backstop.

**Independent Test**: seed a therapy telehealth policy; a guest is denied a media
credential (`403 CONSENT_REQUIRED`) until ACCEPT; DECLINE keeps them held + records it;
a no-policy meeting mints normally. (quickstart §4)

### Backend — DTOs, participant plane, join gate

- [X] **T019** [P] [US1] Add the participant-plane DTOs at
  `apps/api/src/consent/dto/` (class-validator + explicit `@ApiProperty({ type })` — the
  tsx/esbuild no-metadata gotcha): `RequiredConsentDto` (+ item), `AcceptConsentDto`,
  `DeclineConsentDto`, `ConsentDecisionResultDto` per [contracts/consent-join.md](./contracts/consent-join.md).
- [X] **T020** [US1] Implement `apps/api/src/consent/consent-session.service.ts`:
  `getRequired(meetingId, sessionToken)` (resolves subject from the 002 token in-handler,
  raw client scoped by the token `org` claim; calls `ConsentEvaluator`; returns the
  required notices with localized body), `accept(...)` (creates an immutable
  `ConsentRecord(ACCEPT)` for the **currently-effective** version — a stale/superseded
  `policyVersionId` ⇒ `409 CONSENT_VERSION_CONFLICT`; idempotent-in-effect per R10; emits
  `consent.accepted`), `decline(...)` (creates `ConsentRecord(DECLINE)`; emits
  `consent.declined`; returns `allSatisfied:false`). Depends on T016, T019, T013.
- [X] **T021** [US1] Implement `apps/api/src/consent/consent-session.controller.ts`
  (`@Public()`, base `/session/:meetingId/consent`): `GET /required`, `POST /accept`,
  `POST /decline` (token verified in-handler — NOT `@OrgScoped`). Wire both into
  `ConsentModule` (controllers + providers). Depends on T020.
- [X] **T022** [P] [US1] Add the additive join-consent-gate port at
  `apps/api/src/media/join-consent-gate.port.ts` per [contracts/port-adapters.md](./contracts/port-adapters.md)
  §4: `JoinConsentGatePort.evaluateForJoin({ meetingId, occurrenceId, resolvedIdentityKey,
  isHostToken }) → { outcome, requiredPolicyVersionIds }`, the `JOIN_CONSENT_GATE_PORT`
  symbol, and the safe-default `AllowAllJoinConsentGateAdapter` (→ ALLOWED, []). Bind the
  default in `apps/api/src/media/media.module.ts` providers. (Owned-by-004 seam, but
  authored here as the additive change.)
- [X] **T023** [US1] Wire the gate into `apps/api/src/media/media.service.ts` `mintToken`
  (the ONLY change to 004): inject `JOIN_CONSENT_GATE_PORT`; **after** the existing
  `requireAdmitted` (line ~102), call `evaluateForJoin(...)`; on `BLOCKED` raise
  `403 CONSENT_REQUIRED` and record `consent.join_denied` **before** any credential is
  minted. The `mintToken` response shape + media model UNCHANGED. Depends on T022.
- [X] **T024** [US1] Implement the real `apps/api/src/consent/join-consent-gate.adapter.ts`
  (`JoinConsentGateAdapter` implements `JoinConsentGatePort`) computing from `ConsentEvaluator`
  (host-token path ALLOWED unless a policy scopes to the host role; returns the unaccepted
  version ids). Repoint `media.module.ts`: import `ConsentModule`, change the binding to
  `useExisting: JoinConsentGateAdapter` (acyclic — `ConsentModule` does not import
  `MediaModule`). Export the adapter from `ConsentModule`. Depends on T022, T016.

### Backend tests — every US1 acceptance criterion + SC

- [X] **T025** [P] [US1] `apps/api/test/us1-consent-join-gate.spec.ts` — the headline path
  (SC-001): seed a required therapy policy; an admitted-but-unaccepted identity calling the
  media-token endpoint is **denied** `403 CONSENT_REQUIRED` and `consent.join_denied` is
  recorded and **no credential is minted** (US1-AS1 negative); after `POST /accept` the
  retry **mints** a token (US1-AS1 positive); a meeting with **no** required policy mints
  normally (US1-AS4). Depends on T024, T021.
- [X] **T026** [P] [US1] `apps/api/test/us1-consent-accept-decline.spec.ts` — ACCEPT creates
  an immutable record naming subject + **exact policyVersionId** + timestamp and flips
  `allSatisfied` (US1-AS1); DECLINE creates an immutable DECLINE record, leaves
  `allSatisfied:false`, and the join stays BLOCKED/held (US1-AS2); a prior-decliner who then
  ACCEPTs gets a fresh ACCEPT and is no longer blocked (US1-AS3); `GET /required` returns
  `{items:[],allSatisfied:true}` for a no-policy meeting (US1-AS4). Depends on T021, T024.
- [X] **T027** [P] [US1] `apps/api/test/us1-consent-decision-audit.spec.ts` — every
  accept/decline is written to the audit trail through the shared recorder
  (`consent.accepted` / `consent.declined`, facts only, no body) and the record is immutable
  (a change of mind is a NEW row, never an edit) (US1-AS5). Depends on T021.
- [X] **T028** [US1] Update the safe-default join-gate test
  `apps/api/test/media-*` (add `apps/api/test/join-consent-gate.port.spec.ts`): the
  `AllowAllJoinConsentGateAdapter` always returns ALLOWED, [] — proving the no-op path is
  correct **independently** of 012 (so 004 is correct before the repoint). Depends on T022.

### Frontend (web) — the pre-join consent dialog (R8; FR-026/SC-011)

- [X] **T029** [P] [US1] Add `apps/web/src/hooks/use-consent.ts` (TanStack Query v5,
  `@repo/api-client` ONLY): `useRequiredConsent(meetingId)` query + `useAcceptConsent` /
  `useDeclineConsent` mutations. (Depends on the api-client regen — see T036; author the
  hook against the generated types after T036, but the file can be scaffolded in parallel.)
- [X] **T030** [US1] Add the consent dialog at
  `apps/web/src/pages/session/consent-dialog.tsx` (the `required-steps-checklist.tsx`
  precedent): **non-dismissable until acknowledged** (focus-trapped, an affirmative
  acknowledgment action required to enable Accept), keyboard-navigable, screen-reader
  operable, required state not by color alone (WCAG 2.2 AA), renders the localized body
  (org override or i18n key). Accept → proceed; Decline → show the localized "consent
  required to join" held outcome. Depends on T029, T017.
- [X] **T031** [US1] Mount the dialog on the join/pre-join path (mounted in
  `apps/web/src/pages/session/room.tsx` — the media-token mint backstop): show it when
  `useRequiredConsent` reports `allSatisfied:false` **before** requesting a
  media token; map the `403 CONSENT_REQUIRED` from `apps/web/src/hooks/use-media-token.ts`
  to re-open the dialog (the gate is the backstop). Depends on T030.
- [X] **T032** [P] [US1] Web tests (Vitest + @testing-library/react, MSW from the OpenAPI
  contract): `apps/web/src/pages/session/consent-dialog.test.tsx` — non-dismissable until
  acknowledged, accept posts + proceeds, decline shows held outcome, a11y (keyboard + roles)
  and i18n (en + hi) (SC-011). Add a `403 CONSENT_REQUIRED` handler case to the join/media
  MSW mocks. Depends on T030, T031.

**Checkpoint**: US1 fully functional — required consent gates the join server-side; the web
dialog captures accept/decline; the no-policy path is ungated. **MVP demoable.**

---

## Phase 4: User Story 2 — a policy version bump invalidates stale acceptances (P1)

**Goal**: publishing an effective v2 means a v1 acceptance no longer satisfies; the
participant must freshly accept v2; acceptances are version-pinned and auditable; a
future-dated draft does not prematurely invalidate. This adds the **admin policy plane**
(author/version/retire) that US1 seeds were standing in for.

**Independent Test**: seed v1, record a v1 accept, publish effective v2 → the participant is
re-prompted; fresh v2 accept unblocks; v1-accept vs v2-accept are distinguishable; a
future-dated v3 does not invalidate the v2 accept. (quickstart §3)

### Backend — admin policy plane (contracts/policies-admin.md)

- [X] **T033** [P] [US2] Add the admin-plane DTOs at `apps/api/src/consent/dto/`:
  `CreateConsentPolicyDto` (+ nested initial-version), `PublishConsentVersionDto`,
  `ConsentPolicySummaryDto`, `ConsentPolicyListDto`, `ConsentPolicyDetailDto` (policy +
  ordered versions) per [contracts/policies-admin.md](./contracts/policies-admin.md)
  (class-validator + explicit `@ApiProperty`).
- [X] **T034** [US2] Implement `apps/api/src/consent/consent-admin.service.ts` over the
  request-scoped `TenantPrismaService` (auto tenant-scoped): `create` (policy + v1 — v1
  must be `version:1` else `409 CONSENT_VERSION_CONFLICT`; duplicate `key` ⇒ 409; emits
  `consent.policy_published` + `consent.version_published`), `list`, `get` (foreign org ⇒
  `404 CONSENT_POLICY_NOT_FOUND`), `publishVersion` (monotonic strictly-greater else 409;
  ≥1 localization required else `422`; never edits a prior version — additive insert only;
  emits `consent.version_published`), `retire` (idempotent; `status=RETIRED`; emits
  `consent.policy_retired`). Depends on T010, T013, T014, T033.
- [X] **T035** [US2] Implement `apps/api/src/consent/consent-admin.controller.ts`
  (`@OrgScoped`, `@RequirePermission('consent:read'|'consent:manage')`): `POST /`,
  `GET /`, `GET /:id`, `POST /:id/versions`, `POST /:id/retire` under
  `/orgs/:orgId/consent-policies`. Wire into `ConsentModule`. Depends on T034.

### Backend tests — every US2 acceptance criterion + SC

- [X] **T036** [P] [US2] `apps/api/test/us2-consent-version-bump.spec.ts` (SC-003): a
  subject with an outstanding v1 ACCEPT is **blocked** once v2 is effective (v1 no longer
  satisfies — US2-AS1); a fresh v2 ACCEPT unblocks (US2-AS2); the accept is **version-pinned**
  — v1-accept and v2-accept rows carry distinct `policyVersionId` and are distinguishable to
  an auditor (US2-AS3); publishing v2 emits `consent.version_published` (supersession) and
  v1's row is **byte-unchanged** and still queryable (US2-AS4); a **future-dated** v3 does
  NOT invalidate the v2 accept until effective (US2-AS5, the not-yet-effective-draft edge).
  Depends on T035, T021.
- [X] **T037** [P] [US2] `apps/api/test/consent-admin-authz.spec.ts`: `consent:manage` is
  Owner/Admin-only and **MFA-gated** (un-MFA'd Owner/Admin ⇒ `403 MFA_ENROLLMENT_REQUIRED`;
  non-Admin ⇒ `403 PERMISSION_DENIED`); an **Auditor** may `GET` (read) but is **denied**
  any author/version/retire (read-only invariant, SC-007); monotonicity + initial-version-1
  conflicts return `409 CONSENT_VERSION_CONFLICT`; the **version body is never editable**
  (no PATCH/PUT surface — additive-only, FR-002). Depends on T035.

### Frontend (admin) — the policy editor with versioning (R8)

- [X] **T038** [P] [US2] Add `apps/admin/src/hooks/use-consent-policies.ts` (TanStack Query,
  `@repo/api-client` ONLY): list / get / create / publish-version / retire + acceptances +
  export. (Author against generated types after the api-client regen, T045.)
- [X] **T039** [US2] Add the admin policy pages (mirror `pages/templates/{index,editor}.tsx`,
  RHF + Zod): `apps/admin/src/pages/consent/index.tsx` (the org catalog with
  latest/currently-effective version columns) and
  `apps/admin/src/pages/consent/editor.tsx` (author a policy; publish a new version with a
  monotonic number + `effectiveFrom`; retire). Register routes in `apps/admin/src/app.tsx`
  (`/consent`, `/consent/new`, `/consent/:id`) + the nav link. Depends on T038, T018.
- [X] **T040** [P] [US2] Admin tests `apps/admin/src/pages/consent/consent.test.tsx`
  (Vitest + RTL, MSW from contract): author → publish v2 → retire happy path; the
  `409 CONSENT_VERSION_CONFLICT` typed error surfaces on a non-monotonic version; i18n (en +
  hi); an Auditor session sees read-only (no author/version/retire controls). Depends on T039.

**Checkpoint**: US2 done — version-aware re-collection + the admin policy plane;
zero silent grandfathering.

---

## Phase 5: User Story 3 — an auditor proves which version was accepted, by whom, when (P1)

**Goal**: immutable, exportable consent evidence (subject + exact version + decision +
timestamp + actor); the records are DB-immutable (tamper-attempt refused); the **009
evidence pack** consent seam is populated; Auditor is read-only; tenant isolation holds.

**Independent Test**: produce accept/decline/withdraw across versions → an Auditor
views/exports them; a direct UPDATE/DELETE on `consent_record` is refused; the session
evidence pack now carries the consent decisions; org B can never see org A's records.
(quickstart §6)

### Backend — evidence surfaces (contracts/evidence.md)

- [X] **T041** [P] [US3] Add the evidence DTOs at `apps/api/src/consent/dto/`:
  `ConsentAcceptanceListDto` (+ item with subject/actor redaction shape) per
  [contracts/evidence.md](./contracts/evidence.md).
- [X] **T042** [US3] Implement the acceptances read+export on
  `apps/api/src/consent/consent-admin.service.ts` (+ controller routes on T035's controller):
  `GET /orgs/:orgId/consent-policies/:id/acceptances` (paginated, newest-first, filters
  `version?`/`decision?`/`subjectKey?`; `consent:read`) and `.../acceptances/export`
  (CSV/JSON via `Accept`/`?format=` — the 006/009 export precedent; `consent:read`,
  read-only). Tenant-scoped via `TenantPrismaService`. Depends on T035, T041.
- [X] **T043** [US3] Implement `EvidencePackService.composeConsent(meetingRef)` in
  `apps/api/src/audit/evidence-pack.service.ts` (mirror the existing `composeFileAccess`,
  R6): read `tenantPrisma.tenant.consentRecord.findMany({ where:{ meetingId }, orderBy:{
  createdAt:'asc' }})` and map each row → `{ consentRef: row.id, outcome: row.decision,
  actor: recordingActor(...), createdAt: row.createdAt.toISOString() }`; replace the
  `consent: []` seam (line ~89) with `consent: await this.composeConsent(keys.meetingRef)`.
  Pack shape UNCHANGED; facts only; redacted by viewer profile; tenant-scoped. Depends on T010.

### Backend tests — every US3 acceptance criterion + SC

- [X] **T044** [P] [US3] `apps/api/test/us3-consent-evidence.spec.ts` (SC-006): an Auditor
  views/exports a session's records showing **subject + exact version + decision + timestamp
  + actor**, self-describing (US3-AS1); the session **evidence pack** now includes the
  session's consent decisions in its `consent` seam, redacted by viewer role (US3-AS3); the
  CSV/JSON export round-trips. Depends on T042, T043, T021.
- [X] **T045** [P] [US3] `apps/api/test/consent-immutability.spec.ts` (SC-005, the
  tamper-attempt): with the **real** `consent_record` table, a direct
  `UPDATE`/`DELETE` (`$executeRawUnsafe`) on a seeded row is **refused** by the
  009-authored append-only trigger (`rejects.toThrow(/append-only/i)`); the row is unchanged.
  **Also reconcile the pre-existing `apps/api/test/consent-record-template.spec.ts`** (009's
  test that CREATEs/DROPs a *simulated* `consent_record`): update it so it no longer
  `DROP TABLE`s / clobbers the now-real table (e.g. assert against the real table or scope
  its DDL to a savepoint) — the real table makes the simulation redundant; keep the binding
  assertion green. Depends on T010.
- [X] **T046** [P] [US3] `apps/api/test/consent-tenant-isolation.spec.ts` (SC-007): an
  Auditor (and any member) in org B can never list/get/export org A's policies or records —
  a foreign id is `404 CONSENT_POLICY_NOT_FOUND` (indistinguishable from nonexistent) on
  every admin + participant surface; the evidence pack NOT_FOUNDs a foreign session; a
  read-only Auditor is denied **all** consent mutations (US3-AS2/AS4/AS5). Depends on T042, T043.

### Frontend (admin) — the auditor acceptances view

- [X] **T047** [US3] Add the acceptances view to `apps/admin/src/pages/consent/acceptances.tsx`
  (route `/consent/:id/acceptances`): a table of records by version (subject, exact
  version, decision badge, actor, timestamp) + an export button; uses `use-consent-policies.ts`
  acceptances query (extend T038). Read-only for the Auditor role. Depends on T039, T038.
- [X] **T048** [P] [US3] Admin test `apps/admin/src/pages/consent/acceptances.test.tsx`
  (RTL + MSW): the table renders subject/version/decision/timestamp; v1-accept vs v2-accept
  are visually distinguishable; export triggers; the Auditor sees no mutation affordances.
  Depends on T047.

**Checkpoint**: US3 done — immutable, exportable, pack-seamed consent evidence; Auditor
read-only; tenant isolation proven.

---

## Phase 6: User Story 5 — consent gates real actions across recording, files, template steps (P1)

> Sequenced **before US4**: US5 is the explicit build-order obligation (fill the three
> seams) and US4 (in-session withdrawal) **depends on the per-action gates US5 installs** to
> prove "a new recording cannot start after withdrawal". The three drop-ins reuse the
> `ConsentEvaluator` (T016) already built.

**Goal**: replace the three safe-default `ConsentGatePort` adapters (008/010/011) with real
verdicts behind the **unchanged** interfaces; required-and-unaccepted ⇒ BLOCKED, accepted ⇒
ALLOWED, no-policy ⇒ safe default; each consuming feature's own invariants still hold.

**Independent Test**: per [contracts/port-adapters.md](./contracts/port-adapters.md) — for
each of recording/files/template, unaccepted ⇒ BLOCKED, accepted ⇒ ALLOWED, no-policy ⇒
ALLOWED, interface unchanged, consumer invariants intact.

### Backend — the three real adapters + binding repoints (research R2)

- [X] **T049** [US5] Implement `apps/api/src/consent/recording-consent-gate.adapter.ts`
  (`RecordingConsentGateAdapter implements ConsentGatePort` from
  `apps/api/src/recording/consent-gate.port.ts` — interface UNCHANGED): resolve the
  meeting's required recording-consent policy (the template's `consentNoticeKey` →
  `ConsentPolicy.key`) and return ALLOWED only when every applicable connected non-host
  participant has accepted the latest effective version (else BLOCKED; ambiguity ⇒ BLOCKED;
  no-policy ⇒ ALLOWED + echo the notice key); via `ConsentEvaluator`. Export from
  `ConsentModule`. Repoint `apps/api/src/recording/recording.module.ts`:
  import `ConsentModule`, change the `CONSENT_GATE_PORT` provider from
  `useClass: AllowAfterNoticeConsentGateAdapter` to `useExisting: RecordingConsentGateAdapter`
  (keep the safe default retained as the documented fallback). `recording.service.ts`
  UNCHANGED. Depends on T016.
- [X] **T050** [US5] Implement `apps/api/src/consent/file-consent-gate.adapter.ts`
  (`FileConsentGateAdapter implements ConsentGatePort` from
  `apps/api/src/files/consent-gate.port.ts` — UNCHANGED): `evaluateForFileExchange` →
  BLOCKED when the meeting's required file-consent policy is unaccepted by the applicable
  subject; else ALLOWED; no-policy ⇒ ALLOWED; via `ConsentEvaluator`. Export from
  `ConsentModule`. Repoint `apps/api/src/files/files.module.ts` `CONSENT_GATE_PORT` to
  `useExisting: FileConsentGateAdapter` (import `ConsentModule`; retain the safe default).
  `files.service.ts` UNCHANGED (it already stores the verdict in `File.consentGateOutcome`).
  Depends on T016.
- [X] **T051** [US5] Implement `apps/api/src/consent/template-consent-gate.adapter.ts`
  (`TemplateConsentGateAdapter implements TemplateConsentGatePort` from
  `apps/api/src/templates/consent-gate.port.ts` — UNCHANGED): `evaluateForRequiredStep` →
  ALLOWED only when the required CONSENT policy's latest effective version is accepted by the
  applicable subject; BLOCKED otherwise; `source` a PII-free label (e.g.
  `'CONSENT_ACCEPTED:v2'` / `'CONSENT_REQUIRED'`); no-policy/no-CONSENT-step ⇒ ALLOWED.
  Export from `ConsentModule`. Repoint `apps/api/src/templates/templates.module.ts`
  `TEMPLATE_CONSENT_GATE_PORT` to `useExisting: TemplateConsentGateAdapter` — **import
  `ConsentModule` into `TemplatesModule`** (consuming-imports-owner; `ConsentModule` does
  NOT import `TemplatesModule` for this port — the adapter reads via the raw client, no
  cycle; use `forwardRef` only if an unavoidable edge appears, the 004↔008 precedent).
  `required-steps.service.ts` UNCHANGED. Depends on T016.

### Backend tests — the three drop-ins + US5 acceptance criteria

- [X] **T052** [P] [US5] `apps/api/test/us5-recording-consent-gate.port.spec.ts`: with the
  real adapter bound — required-and-unaccepted ⇒ recording-start **BLOCKED**
  (`403 CONSENT_NOT_SATISFIED`, records 008's own `recording.consent_decision(BLOCKED)` +
  `recording.start_denied`, **no capture/egress/indicator-silence** — 008's invariants hold);
  accepted ⇒ start **proceeds**; no-policy ⇒ ALLOWED (US5-AS1/AS4/AS5). Reuse `recording-helpers`.
  Depends on T049. (Note: the existing `us2-recording-consent-gate.spec.ts` uses a DI
  `StubConsentGate` to test 008's honoring of the verdict — that stays as-is; this new spec
  proves the REAL 012 adapter.)
- [X] **T053** [P] [US5] `apps/api/test/us5-file-consent-gate.port.spec.ts`: consent-gated
  upload-authorize with consent unaccepted ⇒ **BLOCKED** and `File.consentGateOutcome =
  'BLOCKED'`; accepted ⇒ ALLOWED; no-policy ⇒ ALLOWED; file model unchanged (US5-AS2/AS4/AS5).
  Reuse `files-helpers`. Depends on T050.
- [X] **T054** [P] [US5] `apps/api/test/us5-template-consent-gate.port.spec.ts`: a CONSENT
  required step with consent unaccepted ⇒ **BLOCKED** (a satisfy/bypass refused
  `403 REQUIRED_STEP_BYPASS_DENIED`, records 011's `template.required_step_blocked`);
  accepted ⇒ step **SATISFIED** (ALLOWED, records `template.required_step_satisfied`);
  no-policy/no-CONSENT-step ⇒ ALLOWED (US5-AS3/AS4/AS5). Depends on T051.

**Checkpoint**: US5 done — consent now genuinely gates recording-start, file-exchange, and
the template CONSENT step through the unchanged interfaces; the no-consent safe default and
each consumer's invariants hold.

---

## Phase 7: User Story 4 — a participant withdraws consent; the system honors DPDP (P2)

**Goal**: withdrawal is a first-class immutable record that invalidates consent going
forward; on a live session it denies not-yet-taken consent-gated actions (proven via the US5
gates) and notifies the host without retroactive erasure; an erasure request is recorded and
routed to the retention/erasure seam (never executed here). Adds Admin-on-behalf + the
erasure seam.

**Independent Test**: record an accept then a withdraw → the accept is retained, future
joins blocked; in a live session a new recording-start is denied post-withdrawal, the host
is notified; the erasure request is recorded + routed, not force-deleted. (quickstart §5)

### Backend — withdrawal + erasure seam (contracts/consent-withdrawal.md, research R9)

- [X] **T055** [P] [US4] Add the withdrawal/erasure DTOs at `apps/api/src/consent/dto/`:
  `WithdrawConsentDto`, `AdminWithdrawConsentDto`, `ConsentErasureRequestDto`,
  `ErasureRequestResultDto` per [contracts/consent-withdrawal.md](./contracts/consent-withdrawal.md).
- [X] **T056** [P] [US4] Add the retention-erasure seam at
  `apps/api/src/consent/retention-erasure.port.ts`: `RetentionErasurePort.routeErasure(...)`,
  the `RETENTION_ERASURE_PORT` symbol, and the safe-default `RecordOnlyErasureAdapter`
  (records the request, executes nothing — the 014/010 deferred-dependency seam, R9). Bind in
  `ConsentModule`.
- [X] **T057** [US4] Implement withdrawal on `consent-session.service.ts` (self-service) +
  `consent-admin.service.ts` (Admin-on-behalf): create an immutable `ConsentRecord(WITHDRAW)`
  (prior ACCEPT retained; idempotent-in-effect per R10 — a withdraw with no outstanding accept
  is a recorded no-op-effect returning the standing, or `409 CONSENT_DECISION_NOT_APPLICABLE`
  — assert the chosen behavior in tests); Admin path records the **actor distinct from the
  subject** + `onBehalfBasis`; emit `consent.withdrawn`; **notify the host** of an in-progress
  withdrawal via the existing session realtime/notification seam (a non-reshaping push —
  inject the existing `SESSION_REALTIME_PORT`/notification mechanism; no new gateway).
  Depends on T020, T034, T013.
- [X] **T058** [US4] Add the routes: `POST /session/:meetingId/consent/withdraw`
  (participant controller, T021), `POST /orgs/:orgId/consent-policies/:id/withdrawals`
  (admin controller, `consent:manage`), `POST /orgs/:orgId/consent-erasure-requests` (admin
  controller, `consent:manage`; `202`, routes via `RetentionErasurePort`, emits
  `consent.erasure_requested`). Depends on T057, T056.

### Backend tests — every US4 acceptance criterion + SC

- [X] **T059** [P] [US4] `apps/api/test/us4-consent-withdrawal.spec.ts` (SC-008): WITHDRAW
  creates an immutable record, **retains** the prior ACCEPT, and invalidates going forward —
  a subsequent join requiring that policy is **blocked** until a fresh accept (US4-AS1/AS2);
  the withdrawal is recorded through the shared recorder (`consent.withdrawn`, subject +
  policy+version + actor + timestamp) (US4-AS4); the Admin-on-behalf path records actor ≠
  subject + `onBehalfBasis`. Depends on T058.
- [X] **T060** [P] [US4] `apps/api/test/us4-consent-in-session-effect.spec.ts` (SC-008): in a
  live session, after a participant withdraws, a **new recording-start is denied** (the US5
  recording gate now returns BLOCKED for that subject) and the participant is **not**
  retroactively erased from the session; the **host is notified** of the withdrawal
  (US4-AS3). Depends on T058, T049.
- [X] **T061** [P] [US4] `apps/api/test/us4-consent-erasure-request.spec.ts` (FR-017): an
  erasure request is **recorded** (`consent.erasure_requested`) and **routed** to the
  `RETENTION_ERASURE_PORT` seam (the safe-default adapter records, executes nothing — assert
  no artifact is deleted); the request record is itself never erased (US4-AS5). Depends on T058.

### Frontend (web) — the withdraw action

- [X] **T062** [US4] Add a "withdraw consent" affordance to the in-session UI
  (`apps/web/src/pages/session/consent-withdraw.tsx`, mounted in `room.tsx` near the
  required-steps/privacy area) wired to a `useWithdrawConsent` mutation in
  `apps/web/src/hooks/use-consent.ts` (extend T029); show the localized confirmation + the
  resulting "consent withdrawn" state. Depends on T029, T017.
- [X] **T063** [P] [US4] Web test `apps/web/src/pages/session/consent-withdraw.test.tsx`
  (RTL + MSW): the withdraw action posts and reflects the withdrawn state; i18n (en + hi).
  Depends on T062.

**Checkpoint**: US4 done — DPDP withdrawal honored immutably; in-session effects via the US5
gates; erasure recorded + routed, never executed here.

---

## Phase 8: Contract regeneration (gate between backend and any remaining client work)

> Per the build order **backend → api-client regen → frontend**. The frontend hooks
> (T029/T038/T062) and their tests consume `@repo/api-client`, which is generated from the
> OpenAPI contract and **committed**. Run this AFTER all controllers/DTOs (T019–T061) exist
> so the generated types cover every consent endpoint, and BEFORE finalizing the FE hooks.

- [X] **T064** Regenerate the API contract + client:
  `pnpm --filter @repo/api openapi:emit && pnpm --filter @repo/api-client generate`. Commit
  the updated `packages/api-client/src/schema.ts`. Verify the consent endpoints
  (policies-admin, consent-join, withdrawal, evidence) appear in the generated types.
  Depends on all backend controllers/DTOs (T019–T061). Then reconcile the FE hooks
  (T029/T038/T062) against the freshly generated types (fix any drift).

---

## Phase 9: Polish & cross-cutting (after all stories)

- [X] **T065** [P] `apps/api/test/consent-audit-coverage.spec.ts` (SC-010): assert **every**
  consent decision (accept/decline/withdraw) and policy supersession is recorded in the
  hash-chained trail with actor/subject/policy+version/decision/correlationId, and that
  **none** carries the private notice body beyond its identity/version (the payload-scrub +
  typed-constructor guarantee). Depends on T058.
- [X] **T066** [P] `apps/api/test/consent-edge-cases.spec.ts` (the spec's Edge Cases): a
  policy with no currently-effective version imposes no requirement; accept-leave-rejoin
  within the same effective version is **not** re-gated (FR-013); a version bump while
  in-session does **not** eject the live participant; an anonymous **guest** subject's
  decision is attributed via the guest identity; a late-race accept of a now-superseded
  version satisfies that version only; decline-then-accept (accept governs); ambiguous state
  ⇒ deny-and-log. Depends on T058, T024.
- [X] **T067** [P] Run the **regression** of the consuming-feature suites through the REAL
  012 adapters: re-run the 008/010/011 spec groups (`recording-*`, `files-*`, `templates*`,
  `us*-recording*`, `us*-files*`, `us*-template*`) and confirm they pass with the bindings
  repointed (the drop-ins changed no interface). Investigate any failure as a real defect
  (re-run admin/web UI suites in isolation first per the load-flakiness guidance). Depends on
  T049–T051.
- [X] **T068** [P] [POLISH] SC-012 extensibility test (e.g. extend
  `consent-edge-cases.spec.ts` or a dedicated `consent-extensibility.spec.ts`): a new
  vertical's/role's policy is authored + enforced with **no schema change** (content + scope
  only), and the guardian/third-party record fields (`onBehalfBasis`/`relationship`/acting
  party ≠ subject) are present so the V1/V2 guardian flow needs no migration churn (FR-027).
  Depends on T035, T021.
- [ ] **T069** Update the managed agent-context section if required by the orchestrator
  (skip the spec-kit extension hooks per the run rules); ensure no stray `console.log`/`any`
  (lint-enforced). Run `quickstart.md` §8 gates locally.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (P1: T001–T002)** → no deps; start immediately.
- **Foundational (P2: T003–T018)** → depends on Setup; **BLOCKS every user story**. Within
  it: schema chain T003→T004→T005→T006→T007; T008 [P]; migration T009 (after T003–T008) →
  T010; catalogs T011→T012, T013/T014/T015 [P after T011 where noted]; `ConsentEvaluator`
  T016 (after T010) → T016a; i18n T017/T018 [P].
- **US1 (P3)**, **US2 (P4)**, **US3 (P5)**, **US5 (P6)**, **US4 (P7)** → each depends on
  Foundational. Recommended order: **US1 → US2 → US3 → US5 → US4** (US4's in-session test
  T060 depends on the US5 recording gate T049; US2 adds the admin plane US3/US4 extend).
  US1/US2/US3/US5 backends are largely independent after Foundational and **can be
  parallelized across developers**; US4 should follow US5.
- **Contract regen (P8: T064)** → AFTER all backend controllers/DTOs (T019–T061); gates the
  final FE hook reconciliation.
- **Polish (P9: T065–T069)** → after the stories it asserts.

### Critical user-story-independent backbone

`ConsentEvaluator` (T016) is the single source of truth consumed by US1 (join gate T024),
US2 (effective-version reads), US3 (standing in evidence), US5 (all three adapters
T049–T051), and US4 (post-withdrawal verdicts). It MUST be correct (T016a) before any gate.

### Within each story

- DTOs before services before controllers; the safe-default port (where additive) before
  its real adapter before the repoint.
- Backend (incl. its tests) before the api-client regen (T064) before finalizing FE hooks.
- Frontend hook → component → mount → test.
- Every acceptance scenario / SC has a test task; write tests to FAIL first, then implement.

### Parallel opportunities (high-value [P] batches)

- **Foundational**: T003 ∥ (then T007/T008 after the models); T011 then {T013, T014, T015}
  ∥; T017 ∥ T018.
- **US1 backend tests**: T025 ∥ T026 ∥ T027 ∥ T028 (distinct files).
- **US5 adapters**: T049 ∥ T050 ∥ T051 (distinct files, all consume T016) and their tests
  T052 ∥ T053 ∥ T054.
- **US3 tests**: T044 ∥ T045 ∥ T046; **US4 tests**: T059 ∥ T060 ∥ T061.
- **Polish**: T065 ∥ T066 ∥ T067 ∥ T068.

---

## Acceptance-criterion & Success-criterion → task coverage (Article XV traceability)

| Spec item | Task(s) |
|---|---|
| US1-AS1 (accept records exact version + unblocks) | T020, T025, T026 |
| US1-AS2 (decline holds + records) | T020, T026 |
| US1-AS3 (decline→accept unblocks) | T026 |
| US1-AS4 (no-policy ⇒ not gated) | T025, T026 |
| US1-AS5 (decision audited + immutable) | T027, T045 |
| US2-AS1 (v1 no longer satisfies v2) | T036 |
| US2-AS2 (fresh v2 accept unblocks) | T036 |
| US2-AS3 (version-pinned, auditor-distinguishable) | T036, T044 |
| US2-AS4 (supersession recorded; prior retained) | T036, T037 |
| US2-AS5 (future-dated draft does not invalidate) | T036 |
| US3-AS1 (export: subject+version+decision+timestamp) | T044, T047 |
| US3-AS2 (UPDATE/DELETE refused) | T045 |
| US3-AS3 (009 pack consent seam populated) | T043, T044 |
| US3-AS4 (Auditor read-only) | T037, T046 |
| US3-AS5 (cross-tenant isolation) | T046 |
| US4-AS1 (immutable withdraw; accept retained; invalidates) | T059 |
| US4-AS2 (post-withdraw join blocked) | T059 |
| US4-AS3 (in-session new action denied; no erasure; host notified) | T060 |
| US4-AS4 (withdrawal audited) | T059, T065 |
| US4-AS5 (erasure recorded + routed, not executed) | T061 |
| US5-AS1 (recording gate real verdict; invariants hold) | T049, T052 |
| US5-AS2 (file gate real verdict; consentGateOutcome) | T050, T053 |
| US5-AS3 (template CONSENT step real verdict; events) | T051, T054 |
| US5-AS4 (no-policy ⇒ safe default, all 3) | T052, T053, T054 |
| US5-AS5 (interface unchanged; invariants hold) | T052, T053, T054, T067 |
| SC-001 | T025 |
| SC-002 | T026 |
| SC-003 | T036 |
| SC-004 | T026 |
| SC-005 | T045 |
| SC-006 | T044, T043 |
| SC-007 | T037, T046 |
| SC-008 | T059, T060 |
| SC-009 | T052, T053, T054, T067 |
| SC-010 | T027, T065 |
| SC-011 | T032 |
| SC-012 | T068 |

---

## Notes

- **[P]** = different files, no unstarted dependency. Same-file edits (e.g. multiple DTOs in
  `consent/dto/`, multiple routes on one controller, multiple adds to one module) are
  **sequential** unless split into distinct files.
- The **api-client is generated and committed** — never hand-edit `packages/api-client/src/schema.ts`;
  regenerate via T064. Frontends consume `@repo/api-client` ONLY (Article XIX).
- **Test gate** runs suites **sequentially**: `pnpm -r --workspace-concurrency=1 test` with
  `DATABASE_URL` set; admin/web UI flakiness under load → **re-run that package in isolation**
  before treating it as a defect (orchestrator guidance).
- **Append-only**: never edit a shipped statement in `append_only.sql`; T009 only **pastes**
  the already-authored consent block into the new migration tail.
- **Facts-only audit**: the typed constructors in `consent-events.ts` structurally exclude
  the notice body; assert this in T065 (SC-010).
- Verify the four build-order obligations land: table+trigger (T010/T045), three gate
  drop-ins (T049–T054), join gate (T023–T025), evidence-pack seam (T043/T044), and the
  consuming-feature regression (T067).
