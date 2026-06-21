# Tasks: Sharing, Guest Portals & Public Intake

**Feature Branch**: `055-sharing-guest-intake`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/055-sharing-guest-intake/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED. The NovaFlow constitution mandates every feature ship at least one named
safety-invariant test plus unit + integration coverage (Vitest projects: `unit` → `*.unit.test.ts`,
`integration` → `*.integration.test.ts`, `invariants` → `*.invariant.test.ts`). DB-backed integration
tests skip cleanly when `TEST_DATABASE_URL` is unset.

**Safety invariants proven by this epic**:

- **INV-SHARE-LEAKPROOF** (Art. II/III) — no public/guest/embed resolution ever returns a node outside
  the share scope or from another workspace. Backs SC-002.
  File: `packages/sharing/src/leakproof.invariant.test.ts`
- **INV-ANON-WRITE-BOUNDED** (Art. III/VII) — the only anonymous write is intake; it writes exactly the
  mapped fields to exactly one node attributed to the intake actor, and a token can never escalate to a
  member principal. Backs SC-005/SC-006.
  File: `packages/sharing/src/anon-write-bounded.invariant.test.ts`
- **INV-INTAKE-EXACTLY-ONCE** (Art. VI) — an idempotent intake retry yields exactly one node and at most
  one workflow firing. Backs SC-005/SC-007.
  File: `apps/sync-server/src/intake-exactly-once.invariant.test.ts`

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1, US2, US3, US4) or none (Setup/Foundational/Polish)
- All paths are absolute-from-repo-root NovaFlow paths.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/sharing` package skeleton so every later task has a home.

- [ ] T001 Scaffold the new `@novaflow/sharing` package: create `packages/sharing/package.json`
  (name `@novaflow/sharing`, deps on `@novaflow/permissions`, `@novaflow/shared-kernel`,
  `@novaflow/graph-core`, `@novaflow/novaql`), `packages/sharing/tsconfig.json` (extends repo base,
  strict), and `packages/sharing/src/index.ts` (empty barrel).
- [ ] T002 [P] Add `@novaflow/sharing` to the pnpm workspace + Turborepo graph: register it in
  `packages/sharing` via `pnpm-workspace.yaml` (already glob-covered — verify) and add its
  `typecheck`/`lint`/`build`/`test` wiring so `pnpm turbo run typecheck lint build` picks it up; run
  `pnpm install` to link the new workspace package.
- [ ] T003 [P] Add `@novaflow/sharing` as a dependency of `apps/sync-server/package.json` and of
  `packages/api-client/package.json` so routes and the client can import the share domain.

**Checkpoint**: Empty `@novaflow/sharing` package builds and is linkable from sync-server + api-client.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Durable schema, the framework-agnostic share record + token + repository + resolver, the
public principal-less request path, and read-scope enforcement primitives. NO user story can begin until
this phase is complete — every story resolves a token row and enforces scope through this layer.

**⚠️ CRITICAL**: This phase delivers the leak-proof spine the named invariants protect.

### Schema (durable stores — Art. VI/Security, epic 056)

- [ ] T004 Append migration `0004_shares` to the `MIGRATIONS` array in
  `packages/database/src/migrations.ts` (after `0003_idempotency`): create table `shares`
  (`id` uuid pk, `workspace_id` uuid NOT NULL REFERENCES workspaces, `kind` text CHECK in
  (`public_read`,`guest`,`intake`,`embed`), `token` text NOT NULL, `created_by` uuid, `scope` jsonb
  (explicit node-id set and/or saved-NovaQL-query ref), `expires_at` timestamptz NULL, `revoked_at`
  timestamptz NULL, `created`/`updated` timestamptz), a UNIQUE index on `token`, and a
  `(workspace_id, kind)` index. FR-001/FR-006.
- [ ] T005 In the same `0004_shares` migration string in `packages/database/src/migrations.ts`: create
  table `intake_forms` (`id`, `workspace_id` NOT NULL REFERENCES workspaces, `share_id` uuid REFERENCES
  shares, `target_type` text, `field_map` jsonb (input field → node property + validation), `workflow_id`
  uuid NULL, `published` boolean NOT NULL DEFAULT false, timestamps). FR-016/FR-023.
- [ ] T006 In the same `0004_shares` migration string in `packages/database/src/migrations.ts`: create
  table `share_resolve_attempts` (durable enumeration rate-limit counter: `workspace_id` NULL,
  `source` text, `window_start` timestamptz, `count` int, indexed by `(source, window_start)`) so
  invalid-token resolution throttling is durable, not in-memory. FR-028.

### Domain — record, token, repository, resolver (framework-agnostic, Art. X)

- [ ] T007 [P] Define the `Share` record type + `ShareKind` union (`'public_read'|'guest'|'intake'|'embed'`)
  and `ShareScope`-reference shape in `packages/sharing/src/share.ts`; export from
  `packages/sharing/src/index.ts`. FR-001.
- [ ] T008 [P] Implement high-entropy unguessable token generation + constant-time compare in
  `packages/sharing/src/token.ts` (crypto.randomBytes-backed, URL-safe encoding, fixed length). FR-028.
- [ ] T009 [P] [Test] Unit test token entropy/length and non-leaky (constant-time) compare in
  `packages/sharing/src/token.unit.test.ts` (project: unit). FR-028.
- [ ] T010 Implement `PgShareRepository` (raw `pg`) in `packages/sharing/src/share-repository.ts`:
  `create`, `getById`, `listForWorkspace`, `revoke` (sets `revoked_at` — never destructive), and
  `resolveByToken` (single token-row lookup carrying `workspace_id`). FR-001/FR-002/FR-006. Depends on
  T004, T007.
- [ ] T011 Implement the public token resolver in `packages/sharing/src/resolver.ts`: maps a token to
  `{ workspaceId, kind, scope }` and returns distinct machine-readable codes `SHARE_NOT_FOUND`,
  `SHARE_REVOKED`, `SHARE_EXPIRED`; the resolved row is the SOLE scope authority (ignores client input).
  FR-005/FR-007. Depends on T010.

### Scope-build & read-scope enforcement (reuse ShareScope.forShare as-is)

- [ ] T012 Implement scope construction in `packages/sharing/src/share.ts` (or a `build.ts` it imports)
  that builds a share's node scope EXCLUSIVELY via `ShareScope.forShare(sharer, policy, nodes)` from
  `packages/permissions/src/share-scope.ts`, and rejects an empty effective scope with a validation
  error (never a 500). FR-003/FR-004. Depends on T007.
- [ ] T013 Implement read-scope enforcement helpers in `packages/sharing/src/enforce.ts`:
  `applyScope(nodes, scope)` (in-scope node ids only) and `filterEdges(edges, scope)` (edge returned
  only when BOTH endpoints in scope; an out-of-scope endpoint id is never revealed); re-validate against
  live data so a since-deleted node is omitted, not served. FR-008/FR-009/FR-011.
- [ ] T014 [P] [Test] Unit test `enforce.ts` in `packages/sharing/src/enforce.unit.test.ts`
  (project: unit): partial-in-scope edge omission, out-of-scope endpoint id never leaked, deleted node
  omitted. FR-009/FR-011.

### Public request path + principal-distinct identities (sync-server)

- [ ] T015 Implement `token-principal.ts` in `apps/sync-server/src/token-principal.ts`: resolve a token
  (via the `@novaflow/sharing` resolver) into a principal-DISTINCT identity per kind
  (anonymous public reader, named guest, intake/system actor, embed reader) that can NEVER escalate to a
  member principal. FR-012/FR-030. Depends on T011.
- [ ] T016 Extend `apps/sync-server/src/guards.ts`: add `requireShareToken(req)` and `requireGuest(req)`
  helpers that resolve via `token-principal.ts` WITHOUT the member-header 401 path
  (`requirePrincipal`/`guards.ts:8-10`). FR-005/FR-017. Depends on T015.
- [ ] T017 Extend `apps/sync-server/src/app.ts`: mount the public route group so it is reachable BEFORE
  the dev header-principal `onRequest` hook short-circuits to 401, and wire the epic 041/043 HTTP
  rate-limiter middleware onto the public token-resolve and intake paths (durable counter via
  `share_resolve_attempts`). FR-017/FR-021/FR-028. Depends on T006, T016.

### API-client transport seam (Art. X — shared core)

- [ ] T018 [P] Add typed client functions in `packages/api-client/src/shares.ts`:
  `createShare`, `listShares`, `revokeShare`, `resolveShare`, `submitIntake`, `resolveEmbed` — each
  unwraps `.data` and maps `{ error: { code } }` to typed errors; export from
  `packages/api-client/src/index.ts`. FR-002/FR-031. Depends on T007.
- [ ] T019 [P] [Test] Unit test error-code → typed-error mapping in
  `packages/api-client/src/shares.unit.test.ts` (project: unit) for SHARE_NOT_FOUND/REVOKED/EXPIRED/
  OUT_OF_SCOPE/INTAKE_CLOSED/RATE_LIMITED/PLAN_REQUIRED/PARSE_ERROR. FR-031/SC-010.

**Checkpoint**: A token can be created, persisted durably, resolved over a principal-less HTTP path into
a scope, and read results can be scope-filtered. User stories can now begin.

---

## Phase 3: User Story 1 — Read-only public share link (Priority: P1) 🎯 MVP

**Goal**: A member creates a public share over chosen nodes and gets an unguessable link; an
unauthenticated viewer reads exactly the shared nodes + in-scope edges and nothing else; the member can
revoke; revoked/expired tokens fail with machine-readable codes.

**Independent Test**: Create a share over node A, open the returned link unauthenticated, confirm A and
its in-scope edges return while sibling B does not, then revoke and confirm `SHARE_REVOKED`.

### Tests for User Story 1 (write first, ensure they FAIL) ⚠️

- [ ] T020 [P] [US1] Invariant test `INV-SHARE-LEAKPROOF` in
  `packages/sharing/src/leakproof.invariant.test.ts` (project: invariants): over `ShareScope` + resolver
  + `enforce.ts`, prove no resolution returns an out-of-scope node, no edge with an out-of-scope
  endpoint, and no node from a different `workspace_id` — for arbitrary scope/graph inputs. FR-008/FR-009/
  FR-010/SC-002.
- [ ] T021 [P] [US1] Integration test in `apps/sync-server/src/share-routes.integration.test.ts`
  (project: integration) covering US1 acceptance scenarios 1-5: create share → resolve → A+in-scope edges
  only, B excluded; share over an unreadable node silently excluded + empty-scope rejected (not 500);
  revoke → `SHARE_REVOKED`; expiry → `SHARE_EXPIRED`; audit entry on create + revoke. SC-001/SC-003/
  SC-009.
- [ ] T022 [P] [US1] Web component unit test `apps/web/src/components/public-share-view.unit.test.tsx`
  (project: unit): renders a clear mapped error message (never blank screen) on a revoked/expired token.
  FR-031/SC-010.

### Implementation for User Story 1

- [ ] T023 [US1] Implement authenticated `POST /v1/shares` (create), `GET /v1/shares` (list),
  `GET /v1/shares/:id`, and `DELETE`/revoke in `apps/sync-server/src/share-routes.ts` for `public_read`
  kind: build scope via T012, persist via repository, return `{ data, meta }`, JSON-schema boundary
  validation, reject empty scope with validation code (never 500). FR-002/FR-003/FR-004. Depends on
  T010, T012.
- [ ] T024 [US1] Implement public `GET /v1/shares/resolve/:token` in
  `apps/sync-server/src/share-routes.ts`: principal-less, resolve token → scope, fetch in-scope nodes +
  `filterEdges` in-scope edges only, re-validate against live data, return distinct codes for
  not-found/revoked/expired. FR-005/FR-008/FR-009/FR-010/FR-011. Depends on T011, T013, T016.
- [ ] T025 [US1] Append audit entries via `AuditService.append`
  (`packages/audit/src/audit-service.ts`) on share create and revoke — naming actor + scope — wired in
  `apps/sync-server/src/share-routes.ts`. FR-029/SC-009. Depends on T023.
- [ ] T026 [US1] Register the share routes in `apps/sync-server/src/routes.ts` as thin adapters
  (delegating to `share-routes.ts`). Depends on T023, T024.
- [ ] T027 [P] [US1] Add TanStack Query hooks in `apps/web/src/hooks/use-share.ts` over
  `@novaflow/api-client` `shares.ts` (create/list/revoke/resolve). Depends on T018.
- [ ] T028 [P] [US1] Implement the authed Share button/dialog in
  `apps/web/src/components/share-dialog.tsx` (create a `public_read` share, show the link, revoke) — thin
  presentation, transport via `use-share.ts`. Depends on T027.
- [ ] T029 [P] [US1] Unit test `apps/web/src/components/share-dialog.unit.test.tsx` (project: unit):
  create → link shown, revoke action. Depends on T028.
- [ ] T030 [US1] Implement the public `/share/:token` viewer in
  `apps/web/src/components/public-share-view.tsx`: unauthenticated read render of resolved nodes/edges;
  maps token errors to a rendered message (no blank screen). FR-031/SC-001/SC-010. Depends on T027.
- [ ] T031 [US1] Add the public unauthenticated `/share/:token` route OUTSIDE the auth gate in
  `apps/web/src/app.tsx`, and add the distinct public (token) transport path in
  `apps/web/src/lib/runtime.ts` (separate from member auth). Depends on T030.

**Checkpoint**: US1 fully functional — public read share create → resolve → revoke, leak-proof, audited.
This is the MVP.

---

## Phase 4: User Story 2 — Guest portal: scoped read + comment (Priority: P2)

**Goal**: A member invites an external guest scoped to a subgraph; the guest reads in-scope nodes/edges
and adds comments to in-scope nodes (attributed to the guest identity, visible to members) but cannot
read out-of-scope content or perform any non-comment mutation.

**Independent Test**: Issue a guest token over {A}, read A ok, comment on A ok, read B denied, edit/delete
A denied, member sees the guest's comment attributed to the guest.

### Tests for User Story 2 (write first, ensure they FAIL) ⚠️

- [ ] T032 [P] [US2] Integration test in `apps/sync-server/src/share-routes.integration.test.ts`
  (project: integration) for US2 scenarios 1-5: guest invite issues a scope-bound token + distinct guest
  identity; guest reads A ok; reads B → `OUT_OF_SCOPE`/`FORBIDDEN`; posts comment on A → Comment node +
  `comment_on` edge attributed to guest; update/delete/link/out-of-scope-comment → denied (no mutation);
  member sees guest comment; audit on invite + each comment. SC-004/SC-009.
- [ ] T033 [P] [US2] Extend the authorization invariant in
  `packages/sharing/src/anon-write-bounded.invariant.test.ts` (project: invariants) to assert a guest
  token can NEVER escalate to a member principal and can perform ONLY read + comment within scope.
  FR-013/FR-030. (Shared file with US3; this task adds the guest branch.)

### Implementation for User Story 2

- [ ] T034 [US2] Extend `POST /v1/shares` in `apps/sync-server/src/share-routes.ts` to create a `guest`
  kind share bound to a scope + a distinct guest identity; record an invite audit entry. FR-012/FR-015.
  Depends on T023, T015.
- [ ] T035 [US2] Implement the guest scoped READ route(s) in `apps/sync-server/src/share-routes.ts`
  (resolve guest token → scope, enforce read-scope on node + edge reads, deny out-of-scope with
  `OUT_OF_SCOPE`/`FORBIDDEN`). FR-008/FR-009/FR-013. Depends on T024, T016.
- [ ] T036 [US2] Implement the guest COMMENT route in `apps/sync-server/src/share-routes.ts`: create a
  `comment` node holding the comment body (riding existing `@novaflow/crdt` op plumbing), link it to the
  target via a `comment_on` edge, attribute to the guest identity; reject create/update/delete/link of
  non-comment nodes and comments on out-of-scope targets with a machine-readable error (no mutation).
  FR-013/FR-014. Depends on T035.
- [ ] T037 [US2] Append audit entries via `AuditService.append` on guest invite + every guest comment in
  `apps/sync-server/src/share-routes.ts`. FR-015/FR-029/SC-009. Depends on T034, T036.
- [ ] T038 [P] [US2] Extend `apps/web/src/components/share-dialog.tsx` to create a `guest` invite (scope
  + guest link), via `use-share.ts`. Depends on T028.
- [ ] T039 [US2] Extend `apps/web/src/components/public-share-view.tsx` to render a guest comment-add
  surface for in-scope nodes (read + comment) when the resolved token kind is `guest`. Depends on T030.
- [ ] T040 [P] [US2] Extend mobile guest read+comment in `apps/mobile/src` reusing the
  `@novaflow/api-client` `shares.ts` path (open share link → guest read/comment). Depends on T018.

**Checkpoint**: US1 + US2 both work independently — guest scoped read + comment, leak-proof, audited.

---

## Phase 5: User Story 3 — Public intake form → mapped node + optional workflow (Priority: P2)

**Goal**: An admin publishes a public intake form; an anonymous submitter creates exactly one node of the
configured type with only the mapped fields, optionally firing a workflow exactly once; submissions are
boundary-validated, rate-limited, idempotent, and closed-form-aware.

**Independent Test**: Publish a form mapping {title,description}→`task`, submit anonymously, confirm one
intake-marked `task` node + confirmation + one workflow firing, and that exceeding the rate returns 429
with zero nodes created.

### Tests for User Story 3 (write first, ensure they FAIL) ⚠️

- [ ] T041 [P] [US3] Invariant test `INV-INTAKE-EXACTLY-ONCE` in
  `apps/sync-server/src/intake-exactly-once.invariant.test.ts` (project: invariants): an idempotent
  retry (same `Idempotency-Key`) yields EXACTLY one node and AT MOST one workflow firing. FR-022/SC-005/
  SC-007.
- [ ] T042 [P] [US3] Invariant test `INV-ANON-WRITE-BOUNDED` in
  `packages/sharing/src/anon-write-bounded.invariant.test.ts` (project: invariants): the intake actor
  writes ONLY the mapped fields to exactly one node attributed to the intake/system actor (no property
  injection from unmapped/extra fields) and the intake token can never escalate to a member principal.
  FR-019/FR-030/SC-005/SC-006.
- [ ] T043 [P] [US3] Unit test intake field mapping + boundary validation in
  `packages/sharing/src/intake-form.unit.test.ts` (project: unit): required/type/size validation;
  mapped-fields-only (unmapped/extra fields rejected, no injection). FR-018/FR-019.
- [ ] T044 [P] [US3] Integration test in `apps/sync-server/src/share-routes.integration.test.ts`
  (project: integration) for US3 scenarios 1-6: valid submit → one intake-marked node attributed to
  intake actor + audit; workflow fired once; invalid/oversized → precise code, no node, no 500;
  over-rate → 429 `RATE_LIMITED`, zero nodes; idempotent retry → one node; closed form → `INTAKE_CLOSED`.
  SC-005/SC-006/SC-007/SC-009/SC-010.

### Implementation for User Story 3

- [ ] T045 [US3] Implement `IntakeForm` definition + field→property mapping + boundary validation in
  `packages/sharing/src/intake-form.ts` (required fields, types, max sizes, mapped-fields-only writer).
  FR-016/FR-018/FR-019. Depends on T005, T007.
- [ ] T046 [US3] Implement authed admin form definition/publish/close routes in
  `apps/sync-server/src/share-routes.ts` (create `intake` Share + `intake_forms` row; publish/unpublish).
  FR-016/FR-023. Depends on T010, T045.
- [ ] T047 [US3] Implement public `POST /v1/intake/:token` in `apps/sync-server/src/share-routes.ts`:
  fully anonymous, resolve intake token, validate at boundary, create exactly one node of the configured
  type with ONLY mapped properties marked intake-originated + attributed to the reserved intake/system
  actor (never a forged member), return a confirmation; reject closed form with `INTAKE_CLOSED`, invalid
  input with a precise code (never 500). FR-017/FR-018/FR-019/FR-023. Depends on T015, T045, T046.
- [ ] T048 [US3] Wire the existing claim-first `Idempotency-Key` hook
  (`apps/sync-server/src/idempotency.ts`) into `POST /v1/intake/:token` so a retried submission yields
  exactly one node + at most one workflow firing. FR-022. Depends on T047.
- [ ] T049 [US3] Wire the durable per-form/per-source rate limiter (epic 041/043, counter via
  `share_resolve_attempts`/dedicated table) onto `POST /v1/intake/:token`, returning `429`
  `RATE_LIMITED` with zero node creation past the limit. FR-021/SC-006. Depends on T017, T047.
- [ ] T050 [US3] Fire the configured workflow exactly once per created node via the existing
  `WorkflowRunner` sandbox (`packages/workflow-engine/src/runner.ts`) — quota-bound, runaway killed/
  quarantined, never starving the request path — wired in `apps/sync-server/src/share-routes.ts`.
  FR-020/SC-007. Depends on T047, T048.
- [ ] T051 [US3] Append an audit entry via `AuditService.append` for each intake-created node (actor =
  intake/system actor, affected node) in `apps/sync-server/src/share-routes.ts`. FR-029/SC-009.
  Depends on T047.
- [ ] T052 [P] [US3] Implement the authed admin intake form builder in
  `apps/web/src/components/intake-form-builder.tsx` (define fields/mapping/workflow, publish/close), via
  `use-share.ts`. Depends on T027.
- [ ] T053 [US3] Implement the public `/intake/:token` submission form + confirmation in
  `apps/web/src/components/intake-form-view.tsx`: anonymous submit, render field validation + rate-limit/
  closed errors as messages (no blank screen). FR-031/SC-005/SC-010. Depends on T018.
- [ ] T054 [US3] Add the public unauthenticated `/intake/:token` route OUTSIDE the auth gate in
  `apps/web/src/app.tsx` (reuse the token transport path from `apps/web/src/lib/runtime.ts`).
  Depends on T053, T031.

**Checkpoint**: US1 + US2 + US3 work independently — anonymous intake is bounded, rate-limited,
idempotent, audited, and fires workflows exactly once.

---

## Phase 6: User Story 4 — Public NovaQL-backed embed (plan-gated, leak-proof) (Priority: P3)

**Goal**: A member on an entitled plan creates a read-only embed backed by a saved NovaQL query scoped to
a share scope, returns an embed token + snippet; anonymous viewers see live results filtered to the scope
(never an out-of-scope node); creation on a non-entitled plan returns `PLAN_REQUIRED`.

**Independent Test**: On an entitled plan create a NovaQL-backed embed over a scoped set, load it
anonymously and confirm only in-scope nodes return even when the query would match out-of-scope ones;
on a non-entitled plan confirm `PLAN_REQUIRED`.

### Tests for User Story 4 (write first, ensure they FAIL) ⚠️

- [ ] T055 [P] [US4] Extend the leak-proof invariant in
  `packages/sharing/src/leakproof.invariant.test.ts` (project: invariants): a NovaQL embed result set is
  filtered to the share scope so it can NEVER surface an out-of-scope node even when the raw query matches
  it. FR-025/SC-008.
- [ ] T056 [P] [US4] Integration test in `apps/sync-server/src/share-routes.integration.test.ts`
  (project: integration) for US4 scenarios 1-4: entitled create → embed token + snippet + audit; resolve
  → NovaQL executed, result filtered to scope (out-of-scope match excluded); non-entitled create →
  `PLAN_REQUIRED`; malformed query → `PARSE_ERROR` (line/col), never 500. SC-008/SC-009/SC-010.

### Implementation for User Story 4

- [ ] T057 [US4] Extend `POST /v1/shares` in `apps/sync-server/src/share-routes.ts` to create an `embed`
  kind share referencing a saved NovaQL query + share scope; gate creation behind the plan entitlement
  (epic 050) returning `PLAN_REQUIRED` on a non-entitled plan; return embed token + snippet; audit on
  create. FR-024/FR-026/FR-029. Depends on T023.
- [ ] T058 [US4] Implement public embed resolve in `apps/sync-server/src/share-routes.ts`: principal-less,
  execute the embed's query via `NovaqlExecutor.run` (`packages/novaql/src/executor.ts`), then filter the
  result set to the share scope via `enforce.ts`; return precise `PARSE_ERROR` (line/col) on a malformed
  query, never a 500. FR-025/FR-027. Depends on T011, T013, T016.
- [ ] T059 [P] [US4] Extend `apps/web/src/components/share-dialog.tsx` to create an `embed` (query +
  scope) and copy the embed snippet, via `use-share.ts`; surface `PLAN_REQUIRED` as a message.
  Depends on T028.
- [ ] T060 [US4] Implement the public `/embed/:token` view in `apps/web/src/components/embed-view.tsx`:
  unauthenticated, live NovaQL-backed scoped results; render `PARSE_ERROR`/token errors as messages
  (no blank screen). FR-031/SC-008/SC-010. Depends on T018.
- [ ] T061 [US4] Add the public unauthenticated `/embed/:token` route OUTSIDE the auth gate in
  `apps/web/src/app.tsx` (reuse the token transport path from `apps/web/src/lib/runtime.ts`).
  Depends on T060, T031.

**Checkpoint**: All four user stories are independently functional; embeds are plan-gated and leak-proof.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story hardening, docs, and final gate validation.

- [ ] T062 [P] Author `specs/055-sharing-guest-intake/quickstart.md` (create share → resolve → guest
  comment → intake → embed walkthrough) and run it end-to-end against a local sync-server.
- [ ] T063 [P] Adversarial red-team pass on the public/guest/intake surfaces (Dev Workflow: auth,
  authorization, idempotency, sandbox isolation): brute-force token enumeration (no wrong-vs-revoked
  distinction that aids enumeration), cross-workspace token attempt, client scope-tampering, oversized/
  deeply-nested intake payload — assert each is rejected; record findings as additional cases in
  `apps/sync-server/src/share-routes.integration.test.ts`. FR-007/FR-010/FR-028/edge cases.
- [ ] T064 [P] Add structured logging with request ids on all new public routes in
  `apps/sync-server/src/share-routes.ts` (observability is not optional for shippable services).
- [ ] T065 Run the full gate: `pnpm turbo run typecheck lint build` + Vitest `unit` + `integration` +
  `invariants` projects; confirm all three named invariants
  (`INV-SHARE-LEAKPROOF`, `INV-ANON-WRITE-BOUNDED`, `INV-INTAKE-EXACTLY-ONCE`) pass and DB-backed tests
  skip cleanly without `TEST_DATABASE_URL`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1, T001-T003)**: no dependencies — start immediately.
- **Foundational (Phase 2, T004-T019)**: depends on Setup — BLOCKS all user stories. Delivers the schema,
  domain record/token/repository/resolver, public request path, scope enforcement, and client seam.
- **User Story 1 (Phase 3, P1)**: depends on Foundational. No dependency on other stories — the MVP.
- **User Story 2 (Phase 4, P2)**: depends on Foundational; reuses US1's authed `POST /v1/shares`
  (T023/T034) and public resolve (T024/T035) but is independently testable.
- **User Story 3 (Phase 5, P2)**: depends on Foundational; reuses the token-principal seam (T015) and
  idempotency hook; independent of US1/US2 at the feature level.
- **User Story 4 (Phase 3 P3)**: depends on Foundational; reuses US1's `POST /v1/shares` (T023→T057) and
  the public web token route (T031→T061); independently testable.
- **Polish (Phase 7)**: depends on all targeted user stories being complete.

### User Story Dependencies

- US1 (P1): after Foundational. Standalone MVP.
- US2 (P2): after Foundational; extends share-create + public-resolve seams from US1 but slices cleanly.
- US3 (P2): after Foundational; isolated trust boundary (fully anonymous write), no US1/US2 coupling.
- US4 (P3): after Foundational; thin layer over US1's share-create + public token route.

### Within Each Story

- Tests are written FIRST and must FAIL before implementation (constitution: invariant-first).
- Schema/domain models before repositories; repositories before routes; routes before web components.
- Server route → api-client → web hook → web component → web route registration.

### Critical Path

T001 → T004 → T010 → T011 → T015 → T016 → T017 → (T023/T024) → US1 demo → US2/US3/US4 in parallel.

---

## Parallel Opportunities

- **Setup**: T002, T003 in parallel after T001.
- **Foundational**: T007, T008 in parallel (different files); T009, T014, T018, T019 in parallel
  (distinct test/client files) once their targets exist. T004/T005/T006 share one migration string in
  `migrations.ts` → sequential.
- **Across stories (once Foundational done)**: US1, US2, US3, US4 can be staffed in parallel by different
  developers — each is independently testable. Note `apps/sync-server/src/share-routes.ts` and
  `apps/web/src/app.tsx` are touched by multiple stories, so route-registration tasks (T026, T031, T054,
  T061) and shared-file route additions serialize at merge.
- **Within a story**: all `[P]`-marked test tasks for a story run together first (e.g. T020/T021/T022 for
  US1; T041/T042/T043/T044 for US3); web hook/component/mobile tasks marked `[P]` (T027/T028, T038/T040,
  T052, T059) run in parallel where they touch distinct files.
- **Invariant files note**: `leakproof.invariant.test.ts` is extended by US1 (T020) then US4 (T055), and
  `anon-write-bounded.invariant.test.ts` by US2 (T033) then US3 (T042) — same file across stories, so
  those extensions serialize.

---

## Notes

- `[P]` = different files, no dependency. `[US#]` maps a task to its story for traceability.
- Vitest project routing is by filename suffix: `*.unit.test.ts(x)` → `unit`, `*.integration.test.ts` →
  `integration`, `*.invariant.test.ts` → `invariants`.
- `ShareScope.forShare` (`packages/permissions/src/share-scope.ts`) is reused AS-IS as the sole scope
  source — no new scope model is introduced.
- Revocation sets `revoked_at` (durable, append-friendly) and never destructively deletes history
  (Art. V).
- The resolved token row on the SERVER is the sole authority for scope/identity; client-supplied scope is
  ignored (FR-007).
