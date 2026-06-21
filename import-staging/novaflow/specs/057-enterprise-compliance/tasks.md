# Tasks: Enterprise Identity & Compliance — SSO/SCIM, GDPR/DSAR, Retention & Legal Hold, Admin Console

**Feature Branch**: `057-enterprise-compliance`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/057-enterprise-compliance/` (spec.md, plan.md)

**Tests**: INCLUDED — the constitution mandates at least one named safety-invariant test per feature plus
unit/integration coverage (Vitest projects `unit` / `integration` / `invariants`). Test tasks are NOT
optional here.

**Organization**: Tasks are grouped by user story (US1–US7) so each story is an independently shippable,
independently testable slice. Shared setup and foundational work come first; cross-cutting polish comes last.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on other unfinished tasks)
- **[Story]**: Which user story this task belongs to (US1–US7); `SETUP`/`FOUND`/`POLISH` for shared phases
- All paths are EXACT NovaFlow monorepo paths (absolute from repo root `/Users/fwinfotech/NovaFlow`)

## Named Safety Invariants (Art. I trust spine — these MUST pass)

1. **Erasure invariant**: right-to-erasure renders all subject PII unreadable while the append-only audit
   chain still verifies `ok: true` with zero history rows deleted/updated —
   `packages/compliance/src/eraser.invariant.test.ts` +
   `apps/sync-server/src/erasure-append-only.invariant.test.ts` (SC-007, SC-008).
2. **Legal-hold-veto invariant**: an active legal hold vetoes every retention sweep and erasure over the
   data it covers; the data becomes eligible again only after release —
   `packages/compliance/src/legal-hold.invariant.test.ts` +
   `apps/sync-server/src/legal-hold-veto.invariant.test.ts` (SC-010).
3. **SSO-bounds invariant**: an SSO assertion can never resolve a role higher than `workspace_members`,
   nor a principal across a workspace boundary, nor mint a second session from a replayed assertion —
   `packages/sso/src/sso-resolve.invariant.test.ts` +
   `apps/sync-server/src/sso-enforcement.invariant.test.ts` (SC-002, SC-005).

Supporting invariants: SCIM deprovision (`packages/scim/src/users.invariant.test.ts`, SC-003), SCIM
idempotency (`packages/scim/src/idempotency.invariant.test.ts`, SC-004), SCIM tenant scope
(`packages/scim/src/tenant-scope.invariant.test.ts`, SC-005), retention sweeper
(`packages/retention/src/sweeper.invariant.test.ts`, SC-009/SC-010), cross-workspace API scope
(`apps/sync-server/src/api-tenant-scope.invariant.test.ts` EXTEND, SC-005).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the four new framework-agnostic packages and wire them into the workspace so any
story can build against them.

- [ ] T001 [P] [SETUP] Scaffold `@novaflow/sso` package: create `packages/sso/package.json` (deps
  `@novaflow/shared-kernel`, `jose`/`openid-client`, `@node-saml/node-saml` behind ports),
  `packages/sso/tsconfig.json`, `packages/sso/vitest.config.ts`, and empty `packages/sso/src/index.ts`.
- [ ] T002 [P] [SETUP] Scaffold `@novaflow/scim` package: create `packages/scim/package.json` (deps
  `@novaflow/shared-kernel`, `@novaflow/graph-core`, `@novaflow/permissions`),
  `packages/scim/tsconfig.json`, `packages/scim/vitest.config.ts`, empty `packages/scim/src/index.ts`.
- [ ] T003 [P] [SETUP] Scaffold `@novaflow/compliance` package: create `packages/compliance/package.json`
  (deps `@novaflow/graph-core`, `@novaflow/audit`, `@novaflow/shared-kernel`, `@novaflow/novaql`),
  `packages/compliance/tsconfig.json`, `packages/compliance/vitest.config.ts`, empty
  `packages/compliance/src/index.ts`.
- [ ] T004 [P] [SETUP] Scaffold `@novaflow/retention` package: create `packages/retention/package.json`
  (deps `@novaflow/novaql`, `@novaflow/graph-core`, `@novaflow/audit`, `@novaflow/compliance`),
  `packages/retention/tsconfig.json`, `packages/retention/vitest.config.ts`, empty
  `packages/retention/src/index.ts`.
- [ ] T005 [SETUP] Register the four new packages in `pnpm-workspace.yaml` (if globbing requires it),
  `tsconfig.base.json` path aliases, and the root `turbo.json` pipeline; run `pnpm install` so the new
  workspace packages resolve and `pnpm turbo run typecheck` recognises them.

**Checkpoint**: All four packages exist, install cleanly, and are visible to Turborepo + TS path resolution.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Durable schema, system edge types, permission Actions, the audit pseudonymise path, and the
cross-cutting principal/SCIM resolution seams that EVERY story depends on.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database & schema (migration `0007_enterprise_compliance`)

- [ ] T006 [FOUND] Add migration `0007_enterprise_compliance` to `packages/database/src/migrations.ts`
  creating (all with `workspace_id NOT NULL` + indexes, Art. II): `sso_connections`,
  `federated_identities`, `sso_assertion_replay`, `scim_connections`, `subject_keys`, `dsar_jobs`,
  `erasure_jobs`, `retention_rules`, `legal_holds`. Secrets columns (OIDC client secret, SAML signing
  material, SCIM token digest, wrapped subject key) stored encrypted/non-reversible (FR-045, FR-046).
- [ ] T007 [FOUND] Register the new tables in `packages/database/src/schema.ts` `TABLES` and
  `TRUNCATE_ORDER` (harness reset ordering respects FK direction).
- [ ] T008 [FOUND] EXTEND `packages/database/src/schema.integration.test.ts`: assert each new table +
  expected indexes exist and `workspace_id` is `NOT NULL` on every one (Art. II) — INTEGRATION.

### Shared domain extensions (system edge types, roles, audit path)

- [ ] T009 [P] [FOUND] EXTEND `packages/graph-core/src/domain/edge-types.ts`: add `legal_hold` (veto) edge
  type and ensure the `membership` edge type is in `SYSTEM_EDGE_TYPES` (SCIM membership + hold veto reuse
  `edges`, no bespoke tables).
- [ ] T010 [P] [FOUND] EXTEND `packages/graph-core/src/domain/edge-types.unit.test.ts`: assert the new
  `legal_hold` (and membership) system edge types are registered — UNIT.
- [ ] T011 [P] [FOUND] EXTEND `packages/permissions/src/roles.ts`: add compliance Actions `sso:manage`,
  `scim:manage`, `dsar:export`, `data:erase`, `retention:manage`, `hold:manage` to the role lattice with
  their minimum required role.
- [ ] T012 [P] [FOUND] EXTEND `packages/permissions/src/authz.invariant.test.ts`: assert each new
  compliance Action requires its minimum role and a lower role cannot perform it (no escalation, Art. III)
  — INVARIANT.
- [ ] T013 [FOUND] Add the sanctioned hash-preserving pseudonymise-payload path to
  `packages/audit/src/audit-service.ts` (rewrite a named-subject payload to a pseudonym WITHOUT deleting or
  destructively re-hashing the chain), exported from `packages/audit/src/index.ts`.
- [ ] T014 [FOUND] EXTEND `packages/audit/src/audit-chain.invariant.test.ts`: assert the chain still
  verifies `ok: true` after a pseudonymise-on-erasure sanitisation (no row deleted) — INVARIANT (SC-007).

### Principal / SCIM resolution seams (Art. X — no parallel auth path in routes)

- [ ] T015 [FOUND] CHANGE `apps/sync-server/src/context.ts` (seam contract, doc + types): `Principal`
  additionally resolvable via SSO; introduce the `ScimPrincipal` type (distinct from a user/session
  principal). No route handler changes (FR-003, Art. X).
- [ ] T016 [FOUND] Create `apps/sync-server/src/resolve-principal.ts` registering the (later-built)
  `@novaflow/sso` credential resolver behind the single `resolvePrincipal` seam — additive path only, no
  new route auth (FR-003). (Stub the SSO resolver call until US1 lands it.)
- [ ] T017 [FOUND] Create `apps/sync-server/src/resolve-scim.ts`: a SCIM-token → `ScimPrincipal` resolver
  (constant-time token-digest compare, scoped to exactly one workspace) distinct from the user/session
  principal (FR-009). (Wired to `@novaflow/scim` token verify in US2.)

**Checkpoint**: Schema migrated, edge types + roles + audit path extended, resolution seams in place.
User stories US1–US7 can now proceed (in priority order, or in parallel by slice).

---

## Phase 3: User Story 1 — Sign in through the company IdP (SSO) (Priority: P1) 🎯 MVP

**Goal**: A user federates login (SAML 2.0 SP-initiated + OIDC auth-code/PKCE) against their IdP and is
resolved to the SAME `Principal` as a password session through the existing `resolvePrincipal` seam, with
role read from `workspace_members` — never from IdP claims.

**Independent Test**: Configure a SAML and (separately) an OIDC connection against a mock/test IdP,
complete authentication, confirm a real `Principal` resolved through the seam with the membership role;
confirm forged/replayed/expired/wrong-audience assertions are rejected with a machine-readable auth error
and no session.

### Tests for User Story 1 (write FIRST, ensure they FAIL)

- [ ] T018 [P] [US1] UNIT `packages/sso/src/saml.unit.test.ts`: signed/forged/expired/wrong-audience SAML
  response vectors → accept only the valid one; reject others with a typed error.
- [ ] T019 [P] [US1] UNIT `packages/sso/src/oidc.unit.test.ts`: OIDC ID-token validation (issuer, audience,
  signature via JWKS, nonce, expiry) + nonce/replay rejection.
- [ ] T020 [P] [US1] INVARIANT `packages/sso/src/sso-resolve.invariant.test.ts`: a resolved SSO role is
  never above the `workspace_members` role; no cross-workspace resolution; a replayed assertion mints no
  second session (SC-002, named SSO-bounds invariant, part 1).
- [ ] T021 [P] [US1] INTEGRATION `apps/sync-server/src/sso-routes.integration.test.ts`: SAML + OIDC happy
  path through `/v1/auth/sso/*`; forged/expired/replayed/no-membership rejections return typed auth errors,
  no session (FR-002, FR-005, SC-001, SC-013).
- [ ] T022 [P] [US1] INVARIANT `apps/sync-server/src/sso-enforcement.invariant.test.ts`: SSO-enforced
  workspace refuses member password sign-in but a designated break-glass owner keeps password access; SSO
  role ≤ membership role (SC-002, named SSO-bounds invariant, part 2).

### Implementation for User Story 1

- [ ] T023 [P] [US1] Define ports in `packages/sso/src/ports.ts`: `IdpValidator`
  (`validate(assertion) -> { issuer, subject, claims }`) and `ReplayStore` (seen-assertion-id check) —
  "ports before runtimes".
- [ ] T024 [P] [US1] Implement SAML validation in `packages/sso/src/saml.ts`: signature/issuer/audience/
  expiry verify + assertion-id extraction for replay defence (FR-002).
- [ ] T025 [P] [US1] Implement OIDC validation in `packages/sso/src/oidc.ts`: auth-code+PKCE flow;
  ID-token issuer/aud/signature/nonce/expiry verify against JWKS (FR-002).
- [ ] T026 [US1] Implement `packages/sso/src/resolve.ts` `SsoCredentialResolver`: validated identity →
  `federated_identities` → account → `workspace_members` membership → `Principal` seed; role ALWAYS from
  membership, refuse if no membership unless JIT enabled (FR-003, FR-004, FR-005). Depends on T023–T025.
- [ ] T027 [US1] Implement `packages/sso/src/enforcement.ts`: SSO-enforced vs password vs break-glass-owner
  decision (FR-006, FR-007). Export everything from `packages/sso/src/index.ts`.
- [ ] T028 [US1] Wire the real `SsoCredentialResolver` into `apps/sync-server/src/resolve-principal.ts`
  behind the existing `resolvePrincipal` seam (replace the T016 stub) — no route handler auth change
  (FR-003, Art. X).
- [ ] T029 [US1] Implement `apps/sync-server/src/routes-sso.ts`: `GET /v1/auth/sso/:conn/metadata`,
  `POST|GET /v1/auth/sso/:conn/callback` (SAML + OIDC); `{ data, meta }` envelope, typed errors, never 500
  (FR-043). Register in `apps/sync-server/src/routes.ts`.
- [ ] T030 [US1] Persist SSO state: read/write `sso_connections`, `federated_identities`,
  `sso_assertion_replay` (replay TTL-pruned) via the `pg` repositories the routes/resolver use; client
  secret + signing material encrypted-at-rest, never returned plaintext (FR-001, FR-045, FR-046).

**Checkpoint**: SSO sign-in works end-to-end (SAML + OIDC) via the seam; all US1 tests pass. MVP demoable.

---

## Phase 4: User Story 2 — Automated provisioning & deprovisioning via SCIM 2.0 (Priority: P1)

**Goal**: An IdP's SCIM 2.0 client creates/updates/deactivates Users (→ memberships) and Groups (→
group/team nodes + membership edges); deprovision tombstones the membership edge + revokes sessions; all
scoped to one workspace via a distinct bearer token, idempotent on the IdP external id.

**Independent Test**: Drive `/v1/scim/v2/*`: POST a User (membership appears), POST/PATCH a Group + members
(group node + membership edges), PATCH User `active:false` (edge tombstoned, sessions revoked, no principal
resolves), DELETE/deactivate a Group (edges tombstone). Confirm one-workspace scope, distinct token,
idempotent retry.

### Tests for User Story 2 (write FIRST, ensure they FAIL)

- [ ] T031 [P] [US2] INVARIANT `packages/scim/src/users.invariant.test.ts`: deactivation tombstones the
  membership edge + revokes sessions; user resolves no principal next request; audit history intact
  (SC-003).
- [ ] T032 [P] [US2] INVARIANT `packages/scim/src/idempotency.invariant.test.ts`: replayed create on the
  same external id → exactly one account/membership/group node/edge, 0 duplicates (SC-004, Art. VI).
- [ ] T033 [P] [US2] INVARIANT `packages/scim/src/tenant-scope.invariant.test.ts`: a SCIM token for
  workspace A can never read/mutate workspace B (SC-005, Art. II).
- [ ] T034 [P] [US2] INTEGRATION `apps/sync-server/src/scim-routes.integration.test.ts`: User/Group
  lifecycle, deprovision-then-no-principal, idempotent retry, partial PATCH, unknown-attr ignore, missing/
  invalid token rejection per SCIM error schema (FR-008–FR-014, SC-013).

### Implementation for User Story 2

- [ ] T035 [P] [US2] Implement `packages/scim/src/errors.ts`: the SCIM error schema (status + scimType +
  detail), distinct from the `{ data, meta }`/`DomainError` envelope (FR-043).
- [ ] T036 [P] [US2] Implement `packages/scim/src/schema.ts`: SCIM User/Group resource ↔ NovaFlow account/
  membership/group-node mappers (FR-008, FR-010, FR-011).
- [ ] T037 [P] [US2] Implement `packages/scim/src/token.ts`: per-connection bearer-token mint/digest/verify
  (constant-time), a distinct principal, shown once at creation (FR-009, FR-046).
- [ ] T038 [US2] Implement `packages/scim/src/users.ts`: create/replace/patch/deactivate User; external-id
  idempotency; `active:false` → tombstone membership edge + session-revoke hook; re-activate reuses same
  account (FR-010, FR-012, FR-013, FR-014). Depends on T036, T037.
- [ ] T039 [US2] Implement `packages/scim/src/groups.ts`: create/patch Group → group/team node; add/remove
  member → create/tombstone membership edge (056 grant target) (FR-011). Export the `ScimService` barrel
  from `packages/scim/src/index.ts`.
- [ ] T040 [US2] Wire `apps/sync-server/src/resolve-scim.ts` to `@novaflow/scim` `token.verify` (replace
  T017 stub) and surface `ScimPrincipal` scoped to the token's single workspace (FR-009, Art. II).
- [ ] T041 [US2] Implement `apps/sync-server/src/routes-scim.ts`: `/v1/scim/v2/Users` + `/Groups`
  (POST/GET/PUT/PATCH/DELETE) using the SCIM error schema; every SCIM event audited via `AuditService`
  with the SCIM connection as actor (FR-008, FR-009, FR-015). Register in `apps/sync-server/src/routes.ts`.
- [ ] T042 [US2] EXTEND `apps/sync-server/src/api-tenant-scope.invariant.test.ts`: a SCIM-token principal
  cannot cross workspaces (SC-005, Art. II) — INVARIANT.

**Checkpoint**: SCIM Users/Groups lifecycle works; deprovision revokes access; all US2 tests pass.

---

## Phase 5: User Story 3 — Subject-access export (DSAR right of access) (Priority: P2)

**Goal**: An authorized officer exports a subject's complete, machine-readable bounded personal-data
subgraph + manifest, per-workspace, with data-minimisation; the export action is audited without leaking
PII into the audit payload.

**Independent Test**: Seed a subject with authored nodes, incident edges, authored content, audit entries
naming them, and a membership; trigger export; confirm the package contains exactly that subject's bounded
subgraph (and minimal cross-references only), in a documented JSON format, and the export is audited.

### Tests for User Story 3 (write FIRST, ensure they FAIL)

- [ ] T043 [P] [US3] UNIT `packages/compliance/src/subject-subgraph.unit.test.ts`: the bounded set
  includes person node + authored nodes + incident edges + authored content + audit-as-actor/target +
  identity linkage, and excludes other subjects' data (FR-016).
- [ ] T044 [P] [US3] UNIT `packages/compliance/src/dsar-minimisation.unit.test.ts`: other subjects' PII is
  excluded; only the subject's own contributions + minimal connecting references; manifest categories
  present (FR-018, SC-006).
- [ ] T045 [P] [US3] INTEGRATION (shared file) `apps/sync-server/src/dsar-erasure-routes.integration.test.ts`
  (DSAR portion): export contents match the seeded expected set; per-workspace scope refused for another
  workspace; unauthorized caller denied with a typed error (never 500); export audited (FR-017, FR-019,
  FR-020, SC-006, SC-013).

### Implementation for User Story 3

- [ ] T046 [US3] Implement `packages/compliance/src/subject-subgraph.ts`: compute the bounded subject
  subgraph (person node, authored nodes, incident edges, authored content, audit entries naming them,
  identity linkage) via `@novaflow/graph-core` ports — computed, not stored (FR-016).
- [ ] T047 [US3] Implement `packages/compliance/src/dsar-export.ts`: assemble the machine-readable JSON
  package + manifest (categories + scope boundary) with the data-minimisation filter (FR-017, FR-018).
  Export `SubjectSubgraph` + `DsarExporter` from `packages/compliance/src/index.ts`.
- [ ] T048 [US3] Implement `apps/sync-server/src/routes-dsar.ts`: `POST|GET /v1/workspaces/:id/dsar/exports`
  + `GET` the export package; gated on `dsar:export` authority (deny others typed, never 500); per-workspace
  scope; record `dsar_jobs`; audit the action without leaking PII (FR-019, FR-020, FR-045). Register in
  `apps/sync-server/src/routes.ts`.

**Checkpoint**: DSAR export produces a correct, minimised, audited package; all US3 tests pass.

---

## Phase 6: User Story 4 — Right-to-erasure via crypto-shred / pseudonymise (Priority: P2)

**Goal**: Erasure crypto-shreds the per-subject key + pseudonymises plaintext PII references so the subject
is unreadable everywhere, while `crdt_ops`/`audit_log` history is never deleted and `audit verify()` still
returns `ok: true`; refused/queued under legal hold; idempotent; double-confirmed; authority-gated.

**Independent Test**: Seed a subject with encrypted content, audit entries, identity records; erase; confirm
content unreadable, name absent from feeds/exports, chain still `ok: true` with 0 rows deleted, re-export
returns only the pseudonymised tombstone, 0 append-only UPDATE/DELETE attempts succeeded.

### Tests for User Story 4 (write FIRST, ensure they FAIL)

- [ ] T049 [P] [US4] INVARIANT `packages/compliance/src/eraser.invariant.test.ts`: after erasure the
  subject is unreadable everywhere AND audit `verify()` returns `ok: true` with 0 history rows touched
  (SC-007/SC-008, named Erasure invariant, part 1).
- [ ] T050 [P] [US4] INVARIANT `apps/sync-server/src/erasure-append-only.invariant.test.ts`: an erasure
  attempt to UPDATE/DELETE an append-only history row is rejected by the DB triggers; `verify()` still
  `ok: true` (SC-008, named Erasure invariant, part 2).
- [ ] T051 [P] [US4] INTEGRATION (shared file) `apps/sync-server/src/dsar-erasure-routes.integration.test.ts`
  (erasure portion): erasure renders subject unreadable; chain verifies; double-erase is an idempotent
  no-op success; erasure under hold refused with a hold-citing reason; cross-workspace refused;
  unauthorized denied typed (FR-021–FR-026, SC-007, SC-013).

### Implementation for User Story 4

- [ ] T052 [P] [US4] Define `packages/compliance/src/ports.ts` `KekProvider` port (wrap/unwrap workspace
  KEK) — "ports before runtimes".
- [ ] T053 [P] [US4] Implement `packages/compliance/src/subject-key.ts`: per-subject key envelope —
  derive/wrap/unwrap/shred under the workspace KEK; persists `subject_keys` `shredded` state (FR-021,
  FR-045, FR-046). Depends on T052.
- [ ] T054 [P] [US4] Implement `packages/compliance/src/pseudonym.ts`: stable, deterministic,
  non-reversible opaque token per subject (FR-021, FR-023).
- [ ] T055 [US4] Implement `packages/compliance/src/eraser.ts`: crypto-shred the per-subject key +
  pseudonymise plaintext PII via the audit hash-preserving path (T013); refuse/queue under legal hold;
  idempotent no-op on already-erased; never DELETE/UPDATE history (FR-021–FR-025). Depends on T046, T053,
  T054, and the legal-hold `isUnderHold` check (US6 T065 — see Dependencies). Export `Eraser` from
  `packages/compliance/src/index.ts`.
- [ ] T056 [US4] Implement `apps/sync-server/src/routes-erasure.ts`: `POST /v1/workspaces/:id/erasures`
  (explicit confirm step) + `GET` status; gated on `data:erase` authority (deny others typed, never 500);
  per-workspace; record `erasure_jobs` for idempotency; audit the erasure fact without re-introducing PII
  (FR-025, FR-026). Register in `apps/sync-server/src/routes.ts`.

**Checkpoint**: Erasure is unreadable-yet-verifiable, hold-aware, idempotent, double-confirmed; all US4
tests pass.

---

## Phase 7: User Story 5 — Retention policies that automatically sweep stale data (Priority: P3)

**Goal**: Admins define retention rules (NovaQL scope + age threshold + `action=tombstone`, validated at
definition time with line/col errors); a durable background sweeper tombstones exactly the in-scope,
over-threshold, non-held data, idempotently, per-workspace, auditing each run.

**Independent Test**: Define a rule over a mixed seeded dataset (matching/non-matching/held); run the
sweeper; confirm only matching, non-held data is tombstoned, others untouched, the sweep audited, re-run
idempotent.

### Tests for User Story 5 (write FIRST, ensure they FAIL)

- [ ] T057 [P] [US5] UNIT `packages/retention/src/rule.unit.test.ts`: a bad scope query → precise line/col
  error, never a raw throw; a bad threshold rejected (FR-027, SC-013).
- [ ] T058 [P] [US5] INTEGRATION `packages/retention/src/sweeper.integration.test.ts`: mixed dataset →
  exact matches tombstoned, out-of-scope/under-threshold untouched, re-run no-op (FR-028, FR-029, SC-009).
- [ ] T059 [P] [US5] INVARIANT `packages/retention/src/sweeper.invariant.test.ts`: held data is never
  swept; a scope query never matches another workspace's data (SC-005, SC-010).
- [ ] T060 [P] [US5] INTEGRATION (shared file) `apps/sync-server/src/retention-hold-routes.integration.test.ts`
  (retention portion): rule create rejects malformed scope with line/col; manual sweep tombstones in-scope;
  sweep audited; malformed rule never 500 (FR-027, FR-031, SC-013).

### Implementation for User Story 5

- [ ] T061 [P] [US5] Implement `packages/retention/src/rule.ts`: rule = NovaQL scope + age threshold +
  `action=tombstone`; `validateRule` validates at definition time via `@novaflow/novaql` `parse` line/col
  errors (FR-027).
- [ ] T062 [US5] Implement `packages/retention/src/sweeper.ts`: find in-scope + over-threshold + non-held
  → tombstone + key-shred for PII; idempotent (skip already-tombstoned); per-workspace; checks the
  legal-hold veto at sweep time; audits each run (FR-028–FR-031). Export `RetentionRule`, `RetentionSweeper`,
  `validateRule` from `packages/retention/src/index.ts`. Depends on T061 + legal-hold veto (US6 T065).
- [ ] T063 [US5] Implement `apps/sync-server/src/routes-retention.ts`:
  `POST|GET|DELETE /v1/workspaces/:id/retention-rules` + `POST .../sweep` (manual trigger); gated on
  `retention:manage`; per-workspace; persist `retention_rules`; typed errors, never 500 (FR-027, FR-031).
  Register in `apps/sync-server/src/routes.ts`.
- [ ] T064 [US5] Implement `apps/sync-server/src/retention-job.ts`: durable scheduled background sweeper
  runner reusing `RetentionSweeper` (not a per-request side effect); per-workspace, structured logging +
  request ids (FR-028, Observability).

**Checkpoint**: Retention rules validate with line/col, the sweeper tombstones exactly the right data
idempotently and is hold-aware; all US5 tests pass.

---

## Phase 8: User Story 6 — Legal hold that vetoes deletion (Priority: P3)

**Goal**: A compliance officer places a legal hold (a hold record + `legal_hold` veto edges to covered
nodes, query-scoped holds re-evaluated) that the sweeper and eraser refuse to cross; release tombstones the
veto edges and re-enables eligibility; place/release are authority-gated, per-workspace, and audited.

**Independent Test**: Place a hold over nodes; run a sweep that would remove them → they survive; attempt
erasure → refused/deferred; release the hold → data eligible again; placing/releasing both audited and
authority-gated.

### Tests for User Story 6 (write FIRST, ensure they FAIL)

- [ ] T065 [P] [US6] INVARIANT `packages/compliance/src/legal-hold.invariant.test.ts`: a live hold vetoes
  every erasure + sweep over its scope; query-scoped holds cover later-matching data; release re-enables
  eligibility (SC-010, named Legal-hold-veto invariant, part 1).
- [ ] T066 [P] [US6] INVARIANT `apps/sync-server/src/legal-hold-veto.invariant.test.ts`: held data survives
  both a retention sweep and an erasure; becomes eligible after release (SC-010, named Legal-hold-veto
  invariant, part 2).
- [ ] T067 [P] [US6] INTEGRATION (shared file) `apps/sync-server/src/retention-hold-routes.integration.test.ts`
  (legal-hold portion): place hold → sweep leaves data intact; erasure refused citing hold; release →
  eligible on next run; place/release by non-authorized denied typed, never 500 (FR-032–FR-036, SC-010,
  SC-013).

### Implementation for User Story 6

- [ ] T068 [US6] Implement `packages/compliance/src/legal-hold.ts` `LegalHoldService`: place/release a
  hold; map to `legal_hold` veto edges over covered nodes; query-scoped re-evaluation (not a frozen list);
  `isUnderHold(node)` consumed by the eraser (T055) and sweeper (T062) (FR-032, FR-033, FR-034, FR-035).
  Also define/extend `HoldVetoChecker` in `packages/compliance/src/ports.ts`. Export from
  `packages/compliance/src/index.ts`.
- [ ] T069 [US6] Implement `apps/sync-server/src/routes-legal-hold.ts`:
  `POST|GET /v1/workspaces/:id/legal-holds` + `DELETE` (release); gated on `hold:manage`; per-workspace;
  persist `legal_holds`; audit place + release; typed errors, never 500 (FR-032, FR-035, FR-036). Register
  in `apps/sync-server/src/routes.ts`.

**Checkpoint**: Holds veto both sweep and erasure, query-scoped holds cover later-matching data, release
re-enables; all US6 tests pass. (Note: T065/T068 must land before US4 T055 and US5 T062 can fully pass — see
Dependencies.)

---

## Phase 9: User Story 7 — Admin Console (Priority: P2)

**Goal**: A single web Admin Console composed over existing routes: member/role mgmt (041), session
list+revoke (041), SSO/SCIM connection status + token rotation (this epic), audit-chain verify (042), and
the effective-permission preview/explain (056); every privileged action server-enforced; no panel
blank-screens; a 401 triggers exactly one refresh+retry.

**Independent Test**: As org_admin, exercise each panel against the real backend (list/role-change/remove
members; list+revoke session → revoked session 401s next request; SSO/SCIM status + rotate token;
audit-verify ok/brokenAt; effective-permission preview matches enforcement). Confirm a non-admin is denied
every privileged action.

### Tests for User Story 7 (write FIRST, ensure they FAIL)

- [ ] T070 [P] [US7] UNIT `apps/web/src/components/admin/admin-console.unit.test.tsx`: a non-admin sees no
  privileged affordances; every panel renders an error banner/boundary on failure (no blank screen);
  401 → exactly one refresh+retry, never a loop (FR-041, FR-042, SC-012, Art. IX).
- [ ] T071 [P] [US7] INTEGRATION `apps/sync-server/src/routes.integration.test.ts` (admin portion, or a new
  `apps/sync-server/src/admin-routes.integration.test.ts`): session revoke → revoked session 401 on next
  request; SSO/SCIM connection GET/PATCH + rotate token; non-admin denied typed (FR-038, FR-039, FR-041,
  SC-012).

### Implementation for User Story 7

- [ ] T072 [US7] Implement `apps/sync-server/src/routes-admin.ts`: `GET` sessions + `DELETE` session
  (revoke → 401 next request); `GET|PATCH` SSO & SCIM connections; rotate SCIM token; all gated server-side
  by role, typed errors (FR-038, FR-039, FR-041). Register in `apps/sync-server/src/routes.ts`.
- [ ] T073 [P] [US7] EXTEND `packages/api-client/src/types.ts`: add `SsoConnection`, `ScimConnection`,
  `DsarExport`, `ErasureJob`, `RetentionRule`, `LegalHold`, `Session` DTOs.
- [ ] T074 [US7] EXTEND `packages/api-client/src/client.ts`: admin methods — `listSessions`/`revokeSession`,
  SSO/SCIM connection CRUD + `rotateScimToken`, `dsarExport`, `erase`, retention rule CRUD + `sweep`,
  legal-hold place/release, and re-expose `verifyAudit` (042) + `effectivePermission` (056) for the console.
  Depends on T073.
- [ ] T075 [P] [US7] EXTEND `packages/view-blocks/src/` (new `admin.ts` view-models): shared view-models for
  members/sessions/identity/trust/permission-preview/compliance panels (Art. X — logic in shared packages).
- [ ] T076 [P] [US7] Implement `apps/web/src/components/admin/admin-console.tsx`: shell with role-gated
  panels (client affordances advisory only — Art. III) (FR-037, FR-041).
- [ ] T077 [P] [US7] Implement `apps/web/src/components/admin/members-panel.tsx`: list/role-change/remove/
  invite (reuses 041 routes) (FR-037).
- [ ] T078 [P] [US7] Implement `apps/web/src/components/admin/sessions-panel.tsx`: list + revoke session
  (revoked → 401 next request) (FR-038).
- [ ] T079 [P] [US7] Implement `apps/web/src/components/admin/identity-panel.tsx`: SSO/SCIM connection
  status, enable/disable, rotate SCIM token (FR-039).
- [ ] T080 [P] [US7] Implement `apps/web/src/components/admin/trust-panel.tsx`: audit-chain verify
  (`ok`/`brokenAt`, head-hash, entry count) — reuses 042 (FR-037).
- [ ] T081 [P] [US7] Implement `apps/web/src/components/admin/permission-preview-panel.tsx`:
  effective-permission preview + explanation, matching enforcement — reuses 056 (FR-040).
- [ ] T082 [P] [US7] Implement `apps/web/src/components/admin/compliance-panel.tsx`: DSAR export, erasure
  (double-confirm), retention rules, legal holds (FR-037, FR-026). All panels reuse
  `apps/web/src/lib/runtime.ts` `AuthProvider.refresh` single-flight 401 path (FR-042, Art. IX).

**Checkpoint**: The Admin Console drives every capability through the product UI, server-enforced, never
blank-screens; all US7 tests pass.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story hardening, the mandated adversarial red-team pass, observability, and gate-green.

- [ ] T083 [POLISH] Adversarial red-team pass on the risky slices (Art. — Quality Gates): forged/replayed
  SSO assertions, cross-workspace SCIM tokens, an erasure that tries to mutate append-only history, and an
  erasure racing a hold placement. Capture each as an explicit assertion in the relevant invariant suite.
- [ ] T084 [P] [POLISH] Structured logging with request ids + a metrics surface on all new services
  (SSO resolve, SCIM provisioning, DSAR/erasure, retention sweeper, legal hold) — Observability requirement.
- [ ] T085 [P] [POLISH] Confirm `apps/mobile/src/` is untouched (Admin Console web-first; mobile admin
  parity out of scope for v1) — assertion/no-op verification only.
- [ ] T086 [POLISH] Run the full gate green: `pnpm turbo run typecheck lint build` + Vitest `unit` +
  `integration` + `invariants` projects; ensure DB-backed tests skip cleanly when `TEST_DATABASE_URL` is
  unset.
- [ ] T087 [POLISH] Walk the quickstart end-to-end (configure SSO → SCIM provision → DSAR export → erase →
  retain → hold → Admin Console) against a running sync-server to validate the seven slices integrate.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately.
- **Foundational (Phase 2)**: depends on Setup. **BLOCKS all user stories** (schema, edge types, roles,
  audit pseudonymise path, resolution seams).
- **User Stories (Phases 3–9)**: all depend on Foundational. Within them, priority order is
  US1, US2 (P1) → US3, US4, US7 (P2) → US5, US6 (P3).
- **Polish (Phase 10)**: depends on all targeted user stories being complete.

### Cross-Story Dependencies (important — these break pure independence)

- **US4 (erasure) and US5 (retention sweeper) consume US6's legal-hold veto** (`isUnderHold` / veto-edge
  check). T055 (eraser) and T062 (sweeper) need `LegalHoldService` from T065/T068. **Build US6's
  `legal-hold.ts` (T068) + its invariant (T065) before completing T055 and T062**, OR land US4/US5 against a
  no-op veto checker port and wire the real one when US6 lands (the port in T052/T068 makes this safe).
- **US7 (Admin Console) reuses every other slice's routes** plus 041/042/056 — its identity/compliance
  panels (T079, T082) are fully meaningful only after US1/US2 (SSO/SCIM connections) and US3–US6 (DSAR/
  erasure/retention/hold) routes exist. The members/sessions/trust/preview panels (T077, T078, T080, T081)
  depend only on 041/042/056 and can be built right after Foundational.
- **The shared integration test files** are written once and filled per story:
  `dsar-erasure-routes.integration.test.ts` (US3 T045 + US4 T051),
  `retention-hold-routes.integration.test.ts` (US5 T060 + US6 T067). Coordinate so both stories' assertions
  land in the same file without clobbering.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation (Invariant-first, Art. — Quality Gates).
- Ports before runtimes (T023, T052, T068 ports) → domain logic → server routes → persistence wiring.
- Domain package logic before the sync-server routes that call it; routes before the web panels that call
  them (US7).

## Parallel Opportunities

- **Setup**: T001–T004 are fully parallel (`[P]`, four separate new packages); T005 follows.
- **Foundational**: T009/T010 (edge types), T011/T012 (roles), and the schema chain T006→T007→T008 run in
  three parallel tracks; T013/T014 (audit path) is a fourth; resolution seams T015→T016, T017 follow.
- **Within a story**, all `[P]`-marked test tasks run together first; then `[P]`-marked port/mapper/schema
  tasks (e.g. US1 T023–T025; US2 T035–T037; US4 T052–T054); convergent service + route tasks are serial.
- **Across stories (with capacity)**: after Foundational, US1 and US2 (both P1, distinct packages
  `@novaflow/sso` vs `@novaflow/scim`) can proceed in parallel; US3+US4 share `@novaflow/compliance` so
  coordinate within it; US5 (`@novaflow/retention`) is parallel to the others except for the US6 veto
  dependency; US7's 041/042/056-only panels can start right after Foundational.
- **Web panels** US7 T076–T082 are largely `[P]` (separate `.tsx` files) once `api-client` (T074) and
  `view-blocks` (T075) expose their methods/view-models.

---

## Notes

- `[P]` = different files, no dependency on another unfinished task.
- `[US#]` maps each task to its story for traceability; `SETUP`/`FOUND`/`POLISH` are shared phases.
- Every story is independently testable at its checkpoint; deliver in priority order for incremental MVPs.
- The three named safety invariants (Erasure, Legal-hold-veto, SSO-bounds) plus the SCIM/retention/
  tenant-scope invariants are the hard sign-off gate (Art. I + Quality Gates) alongside
  `typecheck lint build` and the Vitest `unit`/`integration`/`invariants` projects.
- DB-backed integration/invariant tests must skip cleanly when `TEST_DATABASE_URL` is unset
  (`packages/database/src/testing/harness.ts`).
- Commit after each task or logical group; never 500 for well-formed-but-rejected input (Art. IX); secrets
  never returned in plaintext after creation (FR-046).
