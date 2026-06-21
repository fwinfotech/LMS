# Tasks: Fine-Grained Authorization — Per-node/edge RBAC & Effective-Permission Preview

**Feature Branch**: `056-finegrained-rbac`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/056-finegrained-rbac/`

**Prerequisites**: plan.md (required), spec.md (required for user stories). Builds on Epic 041 (server-resolved Principal; role loaded from `workspace_members`, not the client `x-role` header).

**Tests**: REQUIRED by this project's constitution (Art. I trust spine). Every user story carries unit/integration coverage, and the epic-wide safety invariant is proven by dedicated `*.invariant.test.ts` suites. Vitest projects: **unit** (`*.unit.test.ts`), **integration** (`*.integration.test.ts`), **invariants** (`*.invariant.test.ts`). DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset.

## Named Safety Invariant (this epic proves it)

> **AUTHZ-TRUST-SPINE:** *Effective-permission preview and enforcement always agree; no grant ever raises a principal's access above the grantor's own effective level or across a workspace boundary; and the inbound effective-permission traversal always terminates on cyclic containment.*

Proven by:

- `packages/authz/src/effective-permission.invariant.test.ts` (preview==enforcement; no-escalation; cycle-terminates; workspace isolation in the engine)
- `apps/sync-server/src/grant-routes.invariant.test.ts` (escalation refusal, cross-workspace refusal, revocation timing at the route boundary)
- `apps/sync-server/src/authz.invariant.test.ts` (EXTEND: non-creator member cannot modify; creator/admin can)
- `packages/permissions/src/authz.invariant.test.ts` (EXTEND: ownership-hole closure at the policy layer)

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1–US5), or `—` for cross-cutting Setup/Foundational/Polish
- Every task names an exact NovaFlow file path

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/authz` domain package skeleton so every downstream story has a home.

- [ ] T001 [—] Create the `@novaflow/authz` package manifest at `packages/authz/package.json` (name `@novaflow/authz`, ESM, TS strict; deps: `@novaflow/graph-core`, `@novaflow/permissions`, `@novaflow/shared-kernel`; devDeps inherit the workspace Vitest config) and `packages/authz/tsconfig.json` extending the repo base config.
- [ ] T002 [—] Register `@novaflow/authz` in the workspace: add it to `pnpm-workspace.yaml` (if not glob-covered) and to the Turborepo pipeline so `turbo run build/test --filter=@novaflow/authz` resolves; run `pnpm install` to link.
- [ ] T003 [P] [—] Create the public barrel `packages/authz/src/index.ts` exporting (initially empty re-exports for) `AuthzService`, `PermissionLevel`, `EffectivePermission`, `GrantRef`, `GRANTED_ACCESS_EDGE_TYPE`.

**Checkpoint**: `pnpm --filter @novaflow/authz build` compiles an empty package; workspace graph resolves.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The storage column, the grant edge type, the level ladder, and the bare traversal engine. NOTHING in US1–US5 can land until these exist. **No user-story work begins until this phase is complete.**

### Storage & schema

- [ ] T004 [—] Add migration `0004_node_created_by_and_grants` in `packages/database/src/migrations.ts`: `ALTER TABLE nodes ADD COLUMN created_by uuid REFERENCES accounts(id)`; add a partial index `CREATE INDEX ... ON edges (workspace_id, "to") WHERE type='granted_access' AND deleted IS NULL` for inbound grant traversal. Additive only; append-only triggers (migration `0002`) untouched.
- [ ] T005 [P] [—] EXTEND `packages/database/src/schema.integration.test.ts` (INTEGRATION): assert the `nodes.created_by` column and the `granted_access` partial index exist after migration. (Skips when `TEST_DATABASE_URL` unset.)

### Level ladder (pure)

- [ ] T006 [P] [—] Create `packages/authz/src/levels.ts`: `PermissionLevel` ladder `read < comment < write < admin`, plus `atLeastLevel(a, b)` and `maxLevel(levels)` (most-permissive resolution helper) (FR-009, FR-017).
- [ ] T007 [P] [—] Create `packages/authz/src/levels.unit.test.ts` (UNIT): ladder ordering, `atLeastLevel`, `maxLevel` including ties and the empty set (FR-009, FR-017).

### Grant edge type & mapping (pure)

- [ ] T008 [—] EXTEND `packages/graph-core/src/domain/edge-types.ts`: add `'granted_access'` to `SYSTEM_EDGE_TYPES` so grant edges validate and are protected from arbitrary client mutation.
- [ ] T009 [—] Create `packages/authz/src/grant-edge.ts`: `GRANTED_ACCESS_EDGE_TYPE` const and grant↔edge mapping helpers (subject = `from`, target = `to`, `level` + grantor in `properties`); `edgeToGrantRef` / `grantRefToEdgeInput` (FR-008).

### created_by plumbing through the graph ports (foundation for US1)

- [ ] T010 [—] EXTEND `packages/graph-core/src/domain/types.ts`: add `createdBy: string | null` to `GraphNode` and `createdBy?: string` to `CreateNodeInput` (FR-001, FR-002).
- [ ] T011 [—] EXTEND `packages/graph-core/src/domain/ports.ts`: `NodeRepository.create` accepts `createdBy`; add a grant-edge-aware read method signature if needed for inbound traversal (workspace-scoped) (FR-001, FR-015).
- [ ] T012 [—] EXTEND `packages/graph-core/src/infrastructure/rows.ts`: add `created_by` to `NodeRow` and map it in `rowToNode` (FR-002).
- [ ] T013 [—] EXTEND `packages/graph-core/src/infrastructure/pg-node-repository.ts`: include `created_by` in `NODE_COLUMNS`, the INSERT, and the SELECT projection (FR-001, FR-002). (Depends on T004, T010, T012.)
- [ ] T014 [—] EXTEND `packages/graph-core/src/application/graph-service.ts`: `createNode` threads `createdBy` from input; add grant/revoke/list helpers (`createGrant`, `revokeGrant`, `listGrants`) that go through the edge port only — no SQL in the domain (Art. X) (FR-001, FR-010, FR-011).

### Effective-permission engine core (foundation for US2–US5)

- [ ] T015 [—] Create `packages/authz/src/effective-permission.ts`: inbound, cycle-safe BFS over containment (`part_of`/`child_of`), grant, and membership edges → `{ level, explanation[] }`; visited-set guarantees termination on cycles; traversal never leaves the workspace (FR-015, FR-016, FR-018). (Depends on T006, T009, T011.)
- [ ] T016 [—] Create `packages/authz/src/authz-service.ts`: `AuthzService` composing `PolicyService` (role + ownership) with the traversal — `effectivePermission(principal, target)`, `canRead`, `canModify`, `canDelete`, and `assertCanModify`/`assertCanDelete` throwing typed `FORBIDDEN` errors from `@novaflow/shared-kernel`; most-permissive-wins resolution shared with enforcement (FR-015, FR-017, FR-019, FR-020, FR-023, FR-026). (Depends on T015, T006.)
- [ ] T017 [—] Wire the public barrel `packages/authz/src/index.ts` to export `AuthzService`, `PermissionLevel`, `EffectivePermission`, `GrantRef`, `GRANTED_ACCESS_EDGE_TYPE` (replaces T003 stubs).
- [ ] T018 [—] EXTEND `apps/sync-server/src/routes.ts` (`registerRoutes`): construct `AuthzService` alongside the existing `GraphService`/`PolicyService`, passing the graph ports; expose it to handlers. No behavior change to existing routes yet — this is the wiring seam (FR-027). (Depends on T016.)

**Checkpoint**: Engine compiles and is constructed in the server; ladder + grant-edge mapping + `created_by` plumbing in place. User stories may now begin (US1 → US5 in priority order; independent stories may parallelize).

---

## Phase 3: User Story 1 — Close the created_by ownership hole (Priority: P1) 🎯 MVP

**Goal**: Record who created each node; route every update/delete through the ownership-aware check; non-creator/non-admin members can no longer overwrite another member's node. Pre-existing nodes (no creator) are workspace-administered, never member-open.

**Independent Test**: Create node N as member A; `PATCH`/`DELETE` N as member B (same workspace, same role) is refused with machine-readable `FORBIDDEN` and N is unchanged; the same writes by A and by an org_admin succeed; N's read response exposes the creator.

### Tests for User Story 1 (write first, ensure they FAIL)

- [ ] T019 [P] [US1] EXTEND `packages/permissions/src/authz.invariant.test.ts` (INVARIANT): ownership-hole closure at the policy layer — `assertCanModifyNode` denies a non-creator, non-admin member and allows creator + org_admin; backfill-null creator → org_admin-only (FR-003, FR-004, FR-006).
- [ ] T020 [P] [US1] EXTEND `apps/sync-server/src/authz.invariant.test.ts` (INVARIANT): at the route boundary, a non-creator member cannot `PATCH`/`DELETE`; creator and org_admin can (SC-001, SC-002).
- [ ] T021 [P] [US1] EXTEND `packages/graph-core/src/application/graph-service.integration.test.ts` (INTEGRATION): `created_by` is persisted at create time from input and returned on read (FR-001, FR-002).
- [ ] T022 [P] [US1] EXTEND `apps/sync-server/src/routes.integration.test.ts` (INTEGRATION): end-to-end ownership-hole closure — member A creates, member B's update/delete returns `FORBIDDEN`, A's and admin's succeed, GET exposes `createdBy` (Acceptance 1–5).

### Implementation for User Story 1

- [ ] T023 [US1] EDIT `apps/sync-server/src/routes.ts` `POST /v1/nodes`: set `createdBy` from the resolved Principal's `accountId` (never client-supplied) and pass it into `graphService.createNode` (FR-001, FR-027).
- [ ] T024 [US1] EDIT `apps/sync-server/src/routes.ts` `GET /v1/nodes/:id` (and list): include `createdBy` in the `{ data }` payload so the UI can show ownership (FR-002).
- [ ] T025 [US1] EDIT `apps/sync-server/src/routes.ts` `PATCH /v1/nodes/:id` (routes.ts:77): replace coarse `assertCan('node:update')` with `authz.assertCanModify(principal, node)`; load the node first; return `FORBIDDEN` envelope, never 500 (FR-003, FR-004, FR-005, FR-026). (Depends on T016, T018.)
- [ ] T026 [US1] EDIT `apps/sync-server/src/routes.ts` `DELETE /v1/nodes/:id` (routes.ts:86): replace coarse gate with `authz.assertCanDelete(principal, node)`; delete requires ≥ write, never permitted at comment (FR-003, FR-020). (Depends on T016, T018.)
- [ ] T027 [US1] Implement the backfill default in `packages/authz/src/authz-service.ts`: a node with `createdBy === null` is workspace-administered (only org_admin+ may modify/delete), never member-open (FR-006, Edge Cases). (Depends on T016.)
- [ ] T028 [US1] Ensure workspace isolation in the ownership check (`packages/authz/src/authz-service.ts`): a creator in workspace A has zero modify rights on a node in workspace B (FR-007, SC-006).

**Checkpoint**: US1 fully functional and independently testable — the active security defect is closed. MVP shippable.

---

## Phase 4: User Story 2 — Grant a specific person access to a specific node (Priority: P1)

**Goal**: An owner/admin grants a named member `read`/`comment`/`write`/`admin` on one node via a grant **edge**; the recipient immediately gains exactly that access; revoking the edge removes it; no privilege escalation; workspace-isolated; audited and idempotent.

**Independent Test**: Owner A creates a `write` grant from member B to node N; B can now edit N (was forbidden by US1), still cannot edit sibling M (no grant), and revoking removes B's write access.

### Tests for User Story 2 (write first, ensure they FAIL)

- [ ] T029 [P] [US2] Create `packages/authz/src/effective-permission.unit.test.ts` (UNIT): direct grant raises effective level for the subject only; sibling with no grant stays at role default; revoked (deleted) grant no longer applies (Acceptance 2.1–2.4).
- [ ] T030 [P] [US2] Create `apps/sync-server/src/grant-routes.invariant.test.ts` (INVARIANT): **AUTHZ-TRUST-SPINE** at the route boundary — privilege-escalation grant refused (FR-012, SC-007), cross-workspace grant refused (FR-013, SC-006), revocation takes effect on the next request (Edge Cases / Acceptance 2.4).
- [ ] T031 [P] [US2] EXTEND `apps/sync-server/src/idempotency.invariant.test.ts` (INVARIANT): a retried grant create under the same `Idempotency-Key` yields exactly one edge + one audit entry (FR-014, SC-009).
- [ ] T032 [P] [US2] EXTEND `apps/sync-server/src/routes.integration.test.ts` (INTEGRATION): grant unlock end-to-end — B forbidden on N (US1), A grants `write`, B now edits N, B still forbidden on sibling M, revoke restores forbidden (Acceptance 2.1–2.4).

### Implementation for User Story 2

- [ ] T033 [US2] EXTEND `packages/permissions/src/roles.ts`: add a `'node:grant'` Action (min role member) representing authority to issue grants; keep `assertCanModifyNode` (policy.ts:49) as-is (FR-010).
- [ ] T034 [P] [US2] EXTEND `packages/authz/src/authz-service.ts`: `assertCanGrant(grantor, target, level)` enforcing no-escalation — grantor must hold ≥ `level` effective on the target (FR-012, SC-007). (Depends on T016.)
- [ ] T035 [US2] EXTEND `packages/graph-core/src/application/graph-service.ts`: finalize `createGrant`/`revokeGrant` (soft-delete the edge, Art. V) / `listGrants`, validating subject/target existence and same-workspace membership (FR-008, FR-011, FR-013). (Depends on T014, T009.)
- [ ] T036 [US2] ADD `POST /v1/nodes/:id/grants` in `apps/sync-server/src/routes.ts`: validate body (subject, level), `authz.assertCanGrant`, create the `granted_access` edge via `graphService.createGrant`, honor `Idempotency-Key` (FR-010, FR-012, FR-013, FR-014). (Depends on T034, T035.)
- [ ] T037 [US2] ADD `DELETE /v1/nodes/:id/grants/:grantId` in `apps/sync-server/src/routes.ts`: authorize (admin-on-node or grantor), soft-delete the edge, audit the revoke (FR-011, FR-014). (Depends on T035.)
- [ ] T038 [US2] ADD `GET /v1/nodes/:id/grants` in `apps/sync-server/src/routes.ts`: list active grant edges for the node, workspace-scoped, requiring admin-level access on the node (FR-008, FR-024).
- [ ] T039 [US2] Wire grant create/revoke to `@novaflow/audit` `AuditService.append` with grantor, subject, target, level, in `apps/sync-server/src/routes.ts` (FR-014, SC-009). (Depends on T036, T037.)
- [ ] T040 [US2] Map all grant-route refusals to machine-readable codes (`FORBIDDEN`, `VALIDATION_FAILED`, `NOT_FOUND`) via the existing error handler in `apps/sync-server/src/errors.ts` — never 500 on a well-formed unauthorized/invalid grant (FR-026, Edge Cases).

**Checkpoint**: US1 + US2 both work independently — single-node fine-grained sharing is live, audited, idempotent, and escalation-proof.

---

## Phase 5: User Story 3 — Subtree grants via containment edges (Priority: P2)

**Goal**: A grant on a container (epic/project/folder) flows to all current and future descendants via `part_of`/`child_of` containment, with zero per-child storage; inherited level is never silently elevated; traversal is cycle-safe.

**Independent Test**: Grant B `read` on epic E (tasks T1/T2 `part_of` E); B reads T1/T2 transitively; a task not contained by E stays unreadable; a child added later is immediately covered.

### Tests for User Story 3 (write first, ensure they FAIL)

- [ ] T041 [P] [US3] EXTEND `packages/authz/src/effective-permission.unit.test.ts` (UNIT): subtree inheritance — grant on container reaches descendants; non-descendant excluded; later-added child covered; `read` on E does not elevate to `write` on child (Acceptance 3.1–3.3, 3.5).
- [ ] T042 [P] [US3] EXTEND `packages/authz/src/effective-permission.invariant.test.ts` (INVARIANT): **AUTHZ-TRUST-SPINE** termination — effective permission over a containment **cycle** terminates and returns a result without looping (FR-018, Acceptance 3.4).
- [ ] T043 [P] [US3] EXTEND `apps/sync-server/src/routes.integration.test.ts` (INTEGRATION): subtree grant unlocks descendant reads end-to-end; sibling subtree remains denied; zero per-child grant edges created (SC-004).

### Implementation for User Story 3

- [ ] T044 [US3] EXTEND `packages/authz/src/effective-permission.ts`: include inbound `part_of`/`child_of` containment hops in the BFS so a container grant reaches descendants; emit the containment path into `explanation[]`; reuse the visited-set for cycle safety (FR-015, FR-016, FR-018). (Depends on T015.)
- [ ] T045 [US3] EXTEND `packages/authz/src/authz-service.ts`: `canRead`/`canModify` consult subtree-inherited grants; inherited `read` does not satisfy a `write` action (FR-019, FR-020, Acceptance 3.3). (Depends on T044.)
- [ ] T046 [US3] Verify enforcement reads route through the engine in `apps/sync-server/src/routes.ts` `GET /v1/nodes/:id` so subtree-granted reads succeed and non-contained reads are refused, while preserving the existing role-open read default for members where no restriction applies (FR-019, Assumptions). (Depends on T045.)

**Checkpoint**: US1–US3 work independently — grants now scale to whole projects with no per-child bookkeeping and provably terminate on cycles.

---

## Phase 6: User Story 4 — Effective-permission preview & explain API (Priority: P2)

**Goal**: Answer "what can principal P do on node N, and why?" — return `{ level, explanation[] }` recomputed from the graph, citing the grant edge / containment path / ownership fact / role rule; preview agrees with enforcement; admins can preview anyone, members only themselves; no cross-workspace disclosure.

**Independent Test**: For (B, child task T) where B has a subtree `read` grant via epic E and is not the owner, the endpoint reports level `read` and cites the originating grant edge plus the containment path.

### Tests for User Story 4 (write first, ensure they FAIL)

- [ ] T047 [P] [US4] EXTEND `packages/authz/src/effective-permission.unit.test.ts` (UNIT): explanation content — ownership cited for owner, grant edge + containment path cited for subtree grant, role rule cited for role default, `none` with reason when no access; most-permissive among conflicting grants is reported deterministically (Acceptance 4.1–4.3, 4.6).
- [ ] T048 [P] [US4] EXTEND `packages/authz/src/effective-permission.invariant.test.ts` (INVARIANT): **AUTHZ-TRUST-SPINE** core — for a sampled matrix of (principal, target) across ownership / direct-grant / subtree-grant / role-default, the explained level equals the enforcement decision (preview==enforcement, FR-023, SC-005).
- [ ] T049 [P] [US4] EXTEND `apps/sync-server/src/grant-routes.invariant.test.ts` (INVARIANT): preview self/other guard — a member may preview only their own effective permission; previewing another principal is refused; cross-workspace target refused (FR-024, FR-025, SC-006, Acceptance 4.4–4.5).
- [ ] T050 [P] [US4] EXTEND `apps/sync-server/src/routes.integration.test.ts` (INTEGRATION): `GET /v1/nodes/:id/effective-permission` returns the right level + citations for owner, subtree-grantee, and no-access cases (Acceptance 4.1–4.3).

### Implementation for User Story 4

- [ ] T051 [US4] EXTEND `packages/authz/src/authz-service.ts`: `explain(viewer, subjectPrincipal, target) -> EffectivePermission { level, explanation[] }` reusing the exact same traversal as enforcement (single source of truth so they cannot disagree); resolve conflicts most-permissive-wins (FR-021, FR-022, FR-023, FR-017). (Depends on T044, T016.)
- [ ] T052 [US4] ADD `GET /v1/nodes/:id/effective-permission` in `apps/sync-server/src/routes.ts`: query param for subject principal (defaults to self); enforce the self/other guard (admins → any; members → self only); refuse cross-workspace targets; return the `{ data, meta }` envelope (FR-021, FR-024, FR-025, FR-026). (Depends on T051.)

**Checkpoint**: US1–US4 work independently — administrators can preview and explain any principal's access; the trust spine (preview==enforcement) is proven.

---

## Phase 7: User Story 5 — Grant on edges, and grant to a group (Priority: P3)

**Goal**: Grants whose subject is a team/group node (inherited by members via membership edges; deprovisioning revokes by edge removal) and grants scoped to a specific edge where edge-level control is needed; most-permissive-wins extends to group grants.

**Independent Test**: Grant team T `read` on epic E; a member of T can read E; removing that person from T removes their access — without touching the grant edge.

### Tests for User Story 5 (write first, ensure they FAIL)

- [ ] T053 [P] [US5] EXTEND `packages/authz/src/effective-permission.unit.test.ts` (UNIT): group inheritance via membership edges; removing the membership edge revokes inherited access; direct personal grant vs. weaker group grant resolves to most-permissive (Acceptance 5.1–5.2, 5.4).
- [ ] T054 [P] [US5] EXTEND `apps/sync-server/src/routes.integration.test.ts` (INTEGRATION): group grant to team T unlocks read of E for member P; removing P's membership edge denies it; edge-scoped grant allows the granted edge only and not unrelated edges (Acceptance 5.1–5.3).

### Implementation for User Story 5

- [ ] T055 [US5] EXTEND `packages/authz/src/effective-permission.ts`: traverse the subject's membership edges so a `granted_access` edge whose subject is a team/group node confers on each member; degrade gracefully ("no group resolves") where group/team modeling is incomplete (FR-015, Assumptions). (Depends on T044.)
- [ ] T056 [US5] EXTEND `packages/authz/src/grant-edge.ts` + `packages/authz/src/effective-permission.ts`: allow a grant **target** to be an edge reference and resolve edge-scoped grants for the granted edge only (FR-008, Acceptance 5.3). (Depends on T009, T044.)
- [ ] T057 [US5] EXTEND `apps/sync-server/src/routes.ts`: accept a team/group subject and an edge target in `POST /v1/nodes/:id/grants` (and an edge-grant route variant if required), with the same no-escalation + workspace-isolation guards (FR-008, FR-012, FR-013). (Depends on T036, T056.)

**Checkpoint**: All five user stories independently functional — group-addressed and edge-scoped grants extend the same traversal with no new storage.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Client surfaces, docs, performance proof, and adversarial hardening across all stories.

- [ ] T058 [P] [—] EXTEND `packages/api-client/src/types.ts`: add `Node.createdBy`, `PermissionLevel`, `EffectivePermission`, and `Grant` shapes shared by web + mobile (FR-002, FR-021).
- [ ] T059 [—] EXTEND `packages/api-client/src/client.ts`: add `grantAccess`, `revokeGrant`, `listGrants`, `effectivePermission` methods over the new routes (FR-010, FR-011, FR-021). (Depends on T058, T052.)
- [ ] T060 [P] [—] EXTEND `packages/api-client/src/client.integration.test.ts` (INTEGRATION): the new client methods round-trip against the sync-server (grant → preview → revoke).
- [ ] T061 [P] [—] EXTEND `apps/web/src/components/node-inspector.tsx`: show the recorded creator, a "you can: &lt;level&gt;" affordance, a Share/Grant control, and an effective-permission preview panel; client levels gate UI affordances ONLY — the server is authority (Art. III, FR-027). (Depends on T059.)
- [ ] T062 [P] [—] EXTEND `apps/web/src/components/node-inspector.unit.test.tsx` (UNIT): the inspector renders the creator and the effective-level affordance from API data and never derives authority from the client role.
- [ ] T063 [P] [—] EXTEND `apps/mobile/src/selectors` (and the mobile node surface): expose creator + effective level read-only, reusing `@novaflow/api-client` types (FR-002). (Depends on T058.)
- [ ] T064 [P] [—] Performance proof: add a benchmark/perf assertion in `packages/authz/src/effective-permission.invariant.test.ts` (or a sibling `*.unit.test.ts`) that effective-permission over a ~1,000-node subtree (incl. a cycle) completes under the interactive budget and terminates (SC-008).
- [ ] T065 [—] Adversarial red-team pass on the risky slice (authorization + idempotency + append-only) extending `apps/sync-server/src/grant-routes.invariant.test.ts`: privilege escalation, cross-workspace subject/target/grantor, grantor-downgrade (existing grants persist; grantor can no longer issue equal-or-higher), backfill-default, revocation timing (Edge Cases, plan "Adversarial review").
- [ ] T066 [P] [—] Author/refresh `specs/056-finegrained-rbac/quickstart.md`: grant a node → preview → revoke via curl against the sync-server; run it as the manual validation gate.
- [ ] T067 [P] [—] Update `docs/PRODUCT-GAP-ANALYSIS.md`: mark the Lens-D grant-edges, Bucket-2 effective-permission preview (roadmap-019), and created_by-caveat items delivered by Epic 056.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS all user stories.** Within it: storage (T004) → repository plumbing (T013); ladder (T006) + grant-edge mapping (T009) → engine core (T015) → `AuthzService` (T016) → server wiring (T018).
- **User Stories (Phases 3–7)**: All depend on Foundational completion.
  - **US1 (P1)** depends only on Foundational (created_by plumbing T010–T014 + `AuthzService` T016/T018).
  - **US2 (P1)** depends on Foundational; consumes `AuthzService` + grant helpers. Independently testable; in practice demonstrated against US1's closed hole.
  - **US3 (P2)** depends on Foundational + the engine (T015/T044) and is most meaningful after US2's grant routes exist to create the container grant.
  - **US4 (P2)** depends on the engine + subtree traversal (T044) so explain mirrors enforcement; routes depend on US2 grant routes for a populated graph.
  - **US5 (P3)** extends the engine (T044) and US2 grant routes (T036).
- **Polish (Phase 8)**: Depends on the user stories whose surfaces it exposes (client/UI after US1/US2/US4 routes; gap-analysis after all).

### User Story Dependencies

- **US1 (P1)**: Foundational only — no dependency on other stories. The MVP.
- **US2 (P1)**: Foundational only — independently testable; builds on US1's closed hole conceptually.
- **US3 (P2)**: Foundational + engine; uses US2's grant-create route to seed the container grant.
- **US4 (P2)**: Foundational + engine + subtree traversal (US3's T044); routes use US2's grants.
- **US5 (P3)**: Foundational + engine + US2 grant routes.

### Within Each User Story

- Tests are written FIRST and must FAIL before implementation.
- Engine/domain changes (`packages/authz`, `packages/graph-core`) before route changes (`apps/sync-server`).
- Route changes before client/UI surfaces.
- Each story is completed and validated before moving to the next priority.

### Parallel Opportunities

- **Setup**: T003 [P] runs alongside T001/T002 once the manifest exists.
- **Foundational**: T005 [P], T006 [P], and T007 [P] parallelize; the `created_by` chain (T010→T012→T013) and the engine chain (T009→T015→T016→T017→T018) are sequential.
- **All `[P]` test tasks within a story** run together (different files): US1 T019–T022; US2 T029–T032; US3 T041–T043; US4 T047–T050; US5 T053–T054.
- **Across stories**: once Foundational is done, US1 and US2 can be staffed in parallel by different developers; US3/US4 follow once T044 lands; US5 is last.
- **Polish**: T058, T060, T061/T062, T063, T064, T066, T067 are largely independent `[P]` files; T059 waits on T058 + T052.

---

## Notes

- `[P]` = different files, no dependencies.
- `[Story]` maps each task to a user story (or `—` for cross-cutting) for traceability.
- Each user story is independently completable and testable; stop at any checkpoint to validate.
- All authorization decisions are server-side from membership + grants — never the client `x-role` header (Art. III, FR-027; builds on Epic 041).
- The **AUTHZ-TRUST-SPINE** invariant is the epic's trust spine: preview==enforcement, no escalation, no cross-workspace leak, cycle-safe termination.
