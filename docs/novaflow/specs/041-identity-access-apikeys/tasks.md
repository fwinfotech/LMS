# Tasks: Identity & Access — Real Auth, API Keys, Members & Roles

**Feature Branch**: `041-identity-access-apikeys`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/041-identity-access-apikeys/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories)

**Tests**: REQUIRED by the NovaFlow constitution (Art. I "every feature proves ≥1 safety property with a named invariant test"; Workflow gate runs Vitest `unit` + `integration` + `invariants`). Auth, authorization, and idempotency are flagged risky slices → an adversarial red-team pass is mandatory in Polish.

**Organization**: Tasks are grouped by user story (US1–US4) so each can be implemented and tested independently. IDs are stable (T001…); `[P]` marks tasks that touch different files with no ordering dependency; `[US#]` is the story served.

## Named Safety Invariants This Epic Proves

These are the trust-spine properties the invariant suites below must hold (mapped to Success Criteria):

- **INV-NO-ESCALATION** — No request input (header, body, query) can yield a resolved role higher than the one stored in `workspace_members`, nor an API-key ability beyond `role ∩ scopes` (SC-002, SC-007). Proven by `packages/auth/src/api-keys.invariant.test.ts`, `packages/permissions/src/authz.invariant.test.ts`, `apps/sync-server/src/principal-resolution.invariant.test.ts`.
- **INV-HEADER-NO-PRINCIPAL** — Legacy dev headers (`x-account-id`/`x-workspace-id`/`x-role`) alone resolve NO principal in production config; protected routes answer `401` (SC-001). Proven by `apps/sync-server/src/principal-resolution.invariant.test.ts`.
- **INV-TENANT-UNDER-CREDENTIAL** — A session or API-key principal bound to workspace A reads/queries/mutates 0 rows of workspace B (SC-008, Art. II). Proven by `apps/sync-server/src/api-tenant-scope.invariant.test.ts` (extended).
- **INV-LAST-OWNER** — The final `org_owner` of a workspace can never be removed or demoted (FR-025, US4). Proven by `apps/sync-server/src/members-routes.integration.test.ts` + `packages/permissions/src/authz.invariant.test.ts`.
- **INV-SINGLE-USE-INVITE** — An invitation token is single-use and email-bound; it mints exactly one membership and cannot bind a different identity (FR-023, FR-024, SC-010). Proven by `packages/auth/src/invitations.invariant.test.ts`.
- **INV-REFRESH-ONCE** — A `401` triggers at most one client refresh+retry, never a loop (FR-005, Art. IX). Proven by `packages/api-client/src/auth.invariant.test.ts` (extended).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: Which user story the task serves (US1–US4); `[—]` = Setup/Foundational/Polish
- Every task names an exact NovaFlow file path.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Stand up the new `@novaflow/auth` package and pull in the hashing dependency so all stories can build against it.

- [ ] T001 [—] Create the `@novaflow/auth` package scaffold: `packages/auth/package.json` (name `@novaflow/auth`, ESM, TS strict, depends on `@novaflow/database`, `@novaflow/permissions`, `@novaflow/shared-kernel`), `packages/auth/tsconfig.json`, and an empty barrel `packages/auth/src/index.ts`. Add the package to the pnpm workspace + Turborepo graph.
- [ ] T002 [P] [—] Add the memory-hard hashing dependency (`@node-rs/argon2`) and `@types`/lockfile entries to `packages/auth/package.json`; verify `pnpm install` resolves and `pnpm --filter @novaflow/auth typecheck` runs clean on the empty barrel.
- [ ] T003 [P] [—] Add `@novaflow/auth` as a workspace dependency to `apps/sync-server/package.json` and (token-path only) `apps/web/package.json`; confirm Turborepo `build` ordering picks up the new edge.

**Checkpoint**: `@novaflow/auth` builds empty; the dependency graph is wired.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: DB migration, the credential/session/key/invite primitives, the membership repository, and the `resolvePrincipal` seam that replaces the header hook. **No user story can begin until this phase is complete** — every story consumes the seam and the auth primitives.

**⚠️ CRITICAL**: This phase is the spine. US1–US4 all depend on T010 (seam) and T006–T009 (primitives).

### Database

- [ ] T004 [—] Append migration `0004_auth` to `packages/database/src/migrations.ts`: add `accounts.credential_digest text`, `accounts.credential_updated timestamptz`, and a durable `sessions` table (`id uuid pk`, `account_id`, `token_digest text`, `expires timestamptz`, `revoked boolean`, `created timestamptz`, `last_seen timestamptz`, index on `token_digest`). Additive only; no reshape of existing tables.
- [ ] T005 [—] Register the new table in `packages/database/src/schema.ts`: add `sessions` to `TABLES` and to `TRUNCATE_ORDER` (so the test harness resets it). Extend `packages/database/src/schema.integration.test.ts` to assert the `0004_auth` columns/table exist after migrate.

### Auth domain primitives (`@novaflow/auth`)

- [ ] T006 [P] [—] Implement Argon2id credential hashing in `packages/auth/src/credentials.ts`: `hashCredential(secret)`, `verifyCredential(secret, digest)` (constant-time, uniform failure, never throws on mismatch). Unit test `packages/auth/src/credentials.unit.test.ts`: round-trip, wrong-secret rejection, distinct salts.
- [ ] T007 [P] [—] Implement opaque session tokens in `packages/auth/src/sessions.ts`: `SessionStore` port + `PgSessionStore` adapter (mint via `crypto.randomBytes`, store only `token_digest`, `verify` with `timingSafeEqual`, `expire`, `revoke`, `touch last_seen`). DB-backed integration test `packages/auth/src/sessions.integration.test.ts`: issue → verify → expire → revoke (skips cleanly without `TEST_DATABASE_URL`).
- [ ] T008 [P] [—] Implement API-key primitives in `packages/auth/src/api-keys.ts`: mint (`prefix` + secret), `hashKey`/`verifyKey`, and `validateScopes(scopes)` rejecting any scope not in the `Action` union (imported from `@novaflow/permissions`). **Invariant test** `packages/auth/src/api-keys.invariant.test.ts` proving **INV-NO-ESCALATION**: effective ability = `role ∩ scopes`, a scope outside the role is dropped, an action outside the scope set is denied (SC-002).
- [ ] T009 [P] [—] Implement invitation tokens in `packages/auth/src/invitations.ts`: single-use, email-bound `mint`/`verify`/`consume`. **Invariant test** `packages/auth/src/invitations.invariant.test.ts` proving **INV-SINGLE-USE-INVITE**: a token consumes exactly once and cannot be bound to a different email/account.
- [ ] T010 [P] [—] Implement the durable brute-force counter in `packages/auth/src/rate-limit.ts`: `AttemptCounter` port + `PgAttemptCounter` adapter (per-account/per-IP, windowed, `429` signal) for sign-in + key presentation (FR-008). Unit test `packages/auth/src/rate-limit.unit.test.ts`: increments, window expiry, threshold trip.

### Membership repository (`@novaflow/permissions`)

- [ ] T011 [P] [—] Define the `MembershipRepository` port in `packages/permissions/src/membership-repo.ts`: `getRole(workspaceId, accountId): Promise<Role | null>` and `listMembers(workspaceId)`. Export it from `packages/permissions/src/index.ts`.
- [ ] T012 [—] Implement `PgMembershipRepository` in `packages/permissions/src/pg-membership-repo.ts` querying `workspace_members` (the table that exists but was never read) for role + member list, scoped by `workspace_id`. DB-backed test `packages/permissions/src/pg-membership-repo.integration.test.ts`: role lookup, no-membership → null, multi-workspace returns the per-workspace role.
- [ ] T013 [P] [—] Add `highestAssignableRole(actorRole)` helper to `packages/permissions/src/policy.ts` (an actor may assign at most their own role — no upward grant, FR-021) and export it; unit-cover it in `packages/permissions/src/roles.unit.test.ts`.

### Pure principal assembly + the seam

- [ ] T014 [—] Implement pure principal assembly in `packages/auth/src/resolve.ts`: given a verified session **or** API key plus a `MembershipRepository`, produce a `Principal { accountId, workspaceId, role }` (key path applies `role ∩ scopes`); returns null when no membership exists for the active workspace (FR-010). Export the public surface from `packages/auth/src/index.ts`.
- [ ] T015 [—] Tighten `apps/sync-server/src/context.ts`: type `Principal.role` to the `Role` union from `@novaflow/permissions` and document the new `resolvePrincipal` seam contract (replacing the dev-header note).
- [ ] T016 [—] Implement the seam wiring in `apps/sync-server/src/resolve-principal.ts`: read a session token (cookie/bearer) or `Authorization` API-key header, verify via `@novaflow/auth`, look up role via `PgMembershipRepository`, return the assembled `Principal` (or null). Honor the `AUTH_DEV_HEADERS=1` test/dev flag as the ONLY path that still trusts `x-*` headers; production config ignores them (FR-006, FR-007).
- [ ] T017 [—] Replace the `onRequest` header hook in `apps/sync-server/src/app.ts` with the `resolvePrincipal` seam from T016; thread the `pool` so the seam can reach Postgres. Leave `guards.ts` (`requirePrincipal`/`policyPrincipal`) unchanged — only how `req.principal` is produced changes (FR-007, Art. X).
- [ ] T018 [—] **Invariant test** `apps/sync-server/src/principal-resolution.invariant.test.ts` proving **INV-HEADER-NO-PRINCIPAL** + **INV-NO-ESCALATION**: with `AUTH_DEV_HEADERS` unset, a request bearing only `x-account-id`/`x-workspace-id`/`x-role` resolves NO principal and a protected route answers `401`; no header/body value can raise the resolved role above membership (SC-001, SC-002).

**Checkpoint**: Migration applies, auth primitives + membership repo are tested, and the seam is mounted so requests resolve from credentials. User stories can now proceed (in parallel if staffed).

---

## Phase 3: User Story 1 — Real login replaces the role-picker (Priority: P1) 🎯 MVP

**Goal**: A person registers/signs in with email + secret; the server establishes a session and attributes every request to it. The role-picker is gone; sign-out invalidates the session.

**Independent Test**: Register, sign in with the right secret (session issued) and the wrong secret (uniform auth error, no session); a request with a valid session is attributed to that account, one with no/invalid session is `401`; sign-out invalidates server-side; the sign-in UI exposes zero role-selection controls.

### Tests for User Story 1 (write first, expect FAIL)

- [ ] T019 [P] [US1] Integration test `apps/sync-server/src/auth-routes.integration.test.ts`: register → login (session) → `GET /v1/auth/me` attributed correctly → logout → reuse rejected `401`; wrong-secret + unknown-email return the SAME uniform error and no session (FR-003); repeated failures trip rate-limit `429` (FR-008); no route `500`s on bad input (SC-009).
- [ ] T020 [P] [US1] Web unit test `apps/web/src/components/sign-in.unit.test.tsx`: the sign-in form asserts ZERO role/account/workspace-selection controls and submits email + secret (SC-003, FR-030).

### Implementation for User Story 1

- [ ] T021 [US1] Implement `apps/sync-server/src/routes-auth.ts`: `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/logout`, `POST /v1/auth/refresh`, `GET /v1/auth/me` — all using the `{ data, meta }` envelope, machine-readable `ErrorCode`s, Fastify JSON-schema boundary validation, and uniform login failure (FR-001–FR-005, FR-027). Wire the rate limiter (T010) on login.
- [ ] T022 [US1] Register `routes-auth.ts` in `apps/sync-server/src/routes.ts`.
- [ ] T023 [US1] Append audit entries for sign-in success/failure, sign-out, and refresh in `apps/sync-server/src/routes-auth.ts` via the existing `AuditService` to the append-only `audit_log` (FR-029, Art. V).
- [ ] T024 [P] [US1] Add `Member`, `Session`, `ApiKey`, `Invitation` DTOs to `packages/api-client/src/types.ts` (shared by web + mobile).
- [ ] T025 [US1] Extend `packages/api-client/src/auth.ts`: add the bearer/session-token path and deprecate `x-*` header stamping behind a flag (display-only role; server is authority). Extend `packages/api-client/src/auth.invariant.test.ts` to prove **INV-REFRESH-ONCE** holds with real token refresh (FR-005).
- [ ] T026 [US1] Rewrite `apps/web/src/components/sign-in.tsx` as an email + password form; REMOVE the role/account/workspace pickers (FR-030).
- [ ] T027 [US1] Rework `apps/web/src/store/session.ts` to call register/login/logout/refresh; the role comes from the server (`/v1/auth/me`), never user-picked.
- [ ] T028 [US1] Wire `AuthProvider.refresh` to `POST /v1/auth/refresh` in `apps/web/src/lib/runtime.ts` (single-flight, refresh-once).

**Checkpoint**: A user can register, sign in, be attributed by session, and sign out; the UI has no role selector. US1 is independently demoable (MVP).

---

## Phase 4: User Story 2 — Role comes from membership, not from a header (Priority: P1)

**Goal**: The server resolves role for the active workspace from `workspace_members` + the role matrix, never from client input; an account cannot act in a workspace it does not belong to, and no header elevates the role.

**Independent Test**: Seed a `member` membership in workspace A; an admin-only action is denied while a member-level action is allowed; the account cannot act in workspace B (no membership); an `x-role: org_owner` header does not elevate.

### Tests for User Story 2 (write first, expect FAIL)

- [ ] T029 [P] [US2] Extend the authz invariant suite `packages/permissions/src/authz.invariant.test.ts` to prove **INV-NO-ESCALATION** across resolved principals: for every `(role, action)` the resolved ability matches `MIN_ROLE` and no input can raise it (SC-007).
- [ ] T030 [P] [US2] Extend `apps/sync-server/src/api-tenant-scope.invariant.test.ts` to prove **INV-TENANT-UNDER-CREDENTIAL**: a session principal for workspace A reads/queries/mutates 0 rows of workspace B; selecting a workspace with no membership is rejected (SC-008, FR-010, FR-012).

### Implementation for User Story 2

- [ ] T031 [US2] In `apps/sync-server/src/resolve-principal.ts`, complete the session→role path: resolve the active workspace from the request, require a `workspace_members` row via `PgMembershipRepository`, and reject (no principal) when absent (FR-009, FR-010). Ignore any client-supplied role claim.
- [ ] T032 [US2] Ensure the resolved role reflects the CURRENT stored role on every request (no caching beyond the request) in `apps/sync-server/src/resolve-principal.ts`, so a role change applies on the next request without re-auth (FR-011).
- [ ] T033 [P] [US2] Web: drive the workspace switcher off the server-resolved memberships (only workspaces the account belongs to) and re-resolve role on switch in `apps/web/src/components/workspace-switcher.tsx` and `apps/web/src/store/session.ts`.
- [ ] T034 [US2] Extend `apps/web/src/store/session.invariant.test.ts` to confirm switching the active workspace still purges cached data for the prior workspace and re-resolves role (FR-032, Art. II).

**Checkpoint**: Role is membership-backed end to end; cross-workspace and header-elevation are both blocked. US1 + US2 work independently.

---

## Phase 5: User Story 3 — API keys as a scoped non-interactive principal (Priority: P2)

**Goal**: An admin creates an API key (plaintext shown once) scoped to a subset of the `Action` union with an attached role; a key-borne request resolves to a principal whose ability = `role ∩ scopes`; admins list/revoke; revoked/unknown/malformed keys are `401`.

**Independent Test**: Create a `node:read`-only key; a read route succeeds, a write route is `403` (missing scope); revoke → next use `401`; list/get never expose the secret.

### Tests for User Story 3 (write first, expect FAIL)

- [ ] T035 [P] [US3] Integration test `apps/sync-server/src/api-keys-routes.integration.test.ts`: create returns plaintext secret exactly once + records an `ApiKey` node; `node:read`-only key passes a read route and is `403` on a write (missing scope, FR-016); revoke → next request `401`; unknown vs revoked return an indistinguishable `401` (FR-018); unknown scope at creation is a typed `VALIDATION_FAILED`, never `500` (FR-017, SC-009); list/get never leak the secret (SC-005); same `Idempotency-Key` creates exactly one key (FR-028, SC-010).

### Implementation for User Story 3

- [ ] T036 [US3] Implement `apps/sync-server/src/routes-api-keys.ts`: `POST/GET/DELETE /v1/workspaces/:id/api-keys` — gate create/revoke on `member:manage`, validate scopes against the `Action` union, persist the key as an `ApiKey` node (digest in `properties`, no plaintext), return the plaintext secret only on create, list metadata only, honor `Idempotency-Key` (FR-013, FR-014, FR-017, FR-018, FR-027, FR-028).
- [ ] T037 [US3] In `apps/sync-server/src/routes.ts`, register `routes-api-keys.ts` and create/load `ApiKey` nodes via the existing `GraphService` (workspace-scoped, Art. I/II).
- [ ] T038 [US3] In `apps/sync-server/src/resolve-principal.ts`, add the API-key resolution path: verify the presented key, load the `ApiKey` node, assemble a principal in the key's workspace with ability = `role ∩ scopes`, update `last_used`, and reject revoked/unknown/malformed keys uniformly `401` (FR-015, FR-016, FR-019).
- [ ] T039 [US3] Append audit entries for key create + revoke + (sampled) usage in `apps/sync-server/src/routes-api-keys.ts` / `resolve-principal.ts` to `audit_log` (FR-029, SC-006).
- [ ] T040 [P] [US3] Build the web API-keys surface `apps/web/src/components/api-keys-view.tsx`: create (show secret once), list (metadata only), revoke — affordances gated by the server-resolved role.

**Checkpoint**: API keys are a scoped, revocable, non-interactive principal that can never escalate beyond their role. US1–US3 work independently.

---

## Phase 6: User Story 4 — Member management & invitations (Priority: P2)

**Goal**: An admin lists members, changes roles within their own authority, removes members, and invites by email; an invitee accepts to gain membership. The last owner is protected; plain members are denied.

**Independent Test**: As `org_admin`, list members, promote a `member`, be denied when assigning above own authority, remove a member, create + accept an invite; as a plain `member`, all of these are `403`; removing/demoting the last `org_owner` is refused.

### Tests for User Story 4 (write first, expect FAIL)

- [ ] T041 [P] [US4] Integration test `apps/sync-server/src/members-routes.integration.test.ts`: `org_admin` lists members of A (and 0 from B, FR-020); role-change at/below authority succeeds and above is `403` (FR-021); remove ends membership (target can no longer resolve a principal, FR-022); invite → accept creates exactly one membership, re-accept/dup is a no-op/`CONFLICT` (FR-023, FR-024, SC-010); a plain `member` is `403` on every action (FR-026, SC-007); removing/demoting the last `org_owner` is refused — proving **INV-LAST-OWNER** (FR-025).
- [ ] T042 [P] [US4] Web unit test `apps/web/src/components/members-view.unit.test.tsx`: member-management affordances are hidden/disabled below the required role (FR-031).

### Implementation for User Story 4

- [ ] T043 [US4] Implement `apps/sync-server/src/routes-members.ts`: `GET /v1/workspaces/:id/members` (workspace-scoped list), `PATCH .../members/:accountId` (role change, gated `role:manage`, capped by `highestAssignableRole`, last-owner protected), `DELETE .../members/:accountId` (gated `member:manage`, last-owner protected), `POST .../invites` (gated `member:manage`, single-use email-bound token), `POST /v1/invites/:token/accept` (creates exactly one membership). Envelope + error codes + `Idempotency-Key` on accept (FR-020–FR-026, FR-027, FR-028).
- [ ] T044 [US4] Register `routes-members.ts` in `apps/sync-server/src/routes.ts`; persist invitations as `Invitation` nodes via `GraphService` (workspace-scoped).
- [ ] T045 [US4] Append audit entries for member add/remove/role-change and invite create/accept in `apps/sync-server/src/routes-members.ts` to `audit_log` (FR-029, SC-006).
- [ ] T046 [US4] Extend `packages/permissions/src/authz.invariant.test.ts` to cover **INV-LAST-OWNER** at the policy layer (the last `org_owner` cannot be demoted/removed) so the rule is proven independent of the route (FR-025).
- [ ] T047 [P] [US4] Build the web Members surface `apps/web/src/components/members-view.tsx`: list, change role, remove, invite — affordances gated by the server-resolved role, actions mapped to the member routes (FR-031).

**Checkpoint**: All four user stories are independently functional; member/role management is complete and the last owner is protected.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Mobile auth bridge, adversarial red-team pass (mandated for auth/authz/idempotency), and walkthrough validation.

- [ ] T048 [P] [—] Mobile: adopt the shared `AuthProvider` token path (no new screens this epic) by wiring `@novaflow/api-client` auth in `apps/mobile/src/` so the RN shell authenticates via real sessions.
- [ ] T049 [—] Adversarial red-team pass across auth + authz + idempotency (constitution-mandated for risky slices): extend `apps/sync-server/src/principal-resolution.invariant.test.ts` and `apps/sync-server/src/api-keys-routes.integration.test.ts` with header-bypass, replayed-revoked-credential, cross-workspace-key, concurrent-role-downgrade, credential-stuffing, and timing/enumeration cases (Edge Cases; SC-001/SC-004/SC-008).
- [ ] T050 [P] [—] Author `specs/041-identity-access-apikeys/quickstart.md` validation as an executable walkthrough check: register → sign-in → create key → invite → accept, asserting the `{ data, meta }` envelope and that no secret reappears (SC-005, SC-006).
- [ ] T051 [—] Run the full gate (`pnpm turbo run typecheck lint build` + Vitest `unit` + `integration` + `invariants`) and confirm all six named invariants are green; record any DB-skipped tests when `TEST_DATABASE_URL` is unset.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1, T001–T003)**: No dependencies — start immediately.
- **Foundational (Phase 2, T004–T018)**: Depends on Setup. **BLOCKS all user stories** — every story consumes the `resolvePrincipal` seam (T016/T017) and the auth primitives (T006–T009).
- **User Stories (Phases 3–6)**: All depend on Foundational completion. Once it is done, US1–US4 can proceed in parallel (if staffed) or sequentially by priority (P1 US1 → P1 US2 → P2 US3 → P2 US4).
- **Polish (Phase 7)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **US1 (P1)** — Real login: depends only on Foundational. Delivers the MVP session path consumed by all others.
- **US2 (P1)** — Membership-backed role: depends on Foundational; shares the seam with US1 but is independently testable (membership lookup vs. session issuance). Best done alongside US1.
- **US3 (P2)** — API keys: depends on Foundational (seam, key primitives T008) and on US2's membership-role resolution being present in the seam (T031) so a key's attached role intersects correctly. Independently testable via the key path.
- **US4 (P2)** — Members & invitations: depends on Foundational (membership repo T012, invite primitive T009, `highestAssignableRole` T013); independent of US3.

### Within Each User Story

- Tests (T019/T020, T029/T030, T035, T041/T042) are written FIRST and must FAIL before implementation.
- Domain/primitive before route; route registration before client; server before web/mobile.
- `routes-*.ts` before its registration in `routes.ts`; audit-append tasks after the route handler exists.

### Critical Path

T001 → T004 → T006/T007/T008/T009 → T011/T012 → T014 → T016 → T017 → (US1 T021) → then US2/US3/US4 in priority order → Polish T049/T051.

---

## Parallel Opportunities

- **Setup**: T002 and T003 run in parallel after T001.
- **Foundational**: T006, T007, T008, T009, T010 (distinct `@novaflow/auth` files) run in parallel; T011 and T013 run in parallel with them. T012 follows T011.
- **Per story, tests in parallel**: T019‖T020 (US1), T029‖T030 (US2), T035 (US3), T041‖T042 (US4).
- **Cross-story after Foundational**: US1, US2, US3, US4 can be staffed to different developers simultaneously; the only soft coupling is US3's reliance on T031 (US2 seam path).
- **Web surfaces are [P]**: T024, T033, T040, T047, T048, T050 touch distinct files and parallelize with server work for the same story.

```bash
# Foundational auth primitives (after T001):
Task: "Argon2id credentials in packages/auth/src/credentials.ts"            # T006
Task: "Opaque sessions + PgSessionStore in packages/auth/src/sessions.ts"   # T007
Task: "API-key primitives + invariant in packages/auth/src/api-keys.ts"     # T008
Task: "Single-use invites + invariant in packages/auth/src/invitations.ts"  # T009
Task: "Durable attempt counter in packages/auth/src/rate-limit.ts"          # T010

# US1 tests together (write first, expect FAIL):
Task: "auth-routes.integration.test.ts"            # T019
Task: "sign-in.unit.test.tsx (zero role controls)" # T020
```

---

## Notes

- `[P]` = different files, no dependency on an unfinished task.
- `[Story]` maps each task to US1–US4 for traceability; `[—]` = Setup/Foundational/Polish.
- Constitution gate is hard: `pnpm turbo run typecheck lint build` + Vitest `unit`/`integration`/`invariants` must be green (T051). DB-backed tests skip cleanly without `TEST_DATABASE_URL`.
- Auth/authz/idempotency are risky slices → the adversarial pass (T049) is required sign-off beyond the invariant suites.
- Commit per task or logical group; branch is `041-identity-access-apikeys`, merge `--no-ff`.
