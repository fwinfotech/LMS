# Implementation Plan: Identity & Access — Real Auth, API Keys, Members & Roles

**Branch**: `041-identity-access-apikeys` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/041-identity-access-apikeys/spec.md`

## Summary

Replace the `x-account-id` / `x-workspace-id` / `x-role` dev-header stand-in with the server as the sole
authority on identity and role. A new `@novaflow/auth` package owns credential hashing (Argon2id),
opaque session issuance/verification, API-key hashing, and an invitation-token mechanism — all behind a
single `resolvePrincipal` seam mounted in `apps/sync-server/src/app.ts` (replacing the existing `onRequest`
header hook). Role is resolved per-request by reading the `workspace_members` table (a new
`PgMembershipRepository` in `@novaflow/permissions`) and the existing role matrix (`roles.ts`), never from
client input. API keys are persisted as `ApiKey` nodes (workspace-scoped, so they inherit Art. II
isolation and the graph model) and map onto the existing in-memory `Principal`, with each scope being a
1:1 member of the `Action` union; a key-borne request is authorized only when the action is permitted by
both the key's attached role AND the key's scopes (effective ability = role ∩ scopes). New `/v1` routes
cover auth (register/sign-in/sign-out/refresh), members (list/role-change/remove/invite/accept), and API
keys (create/list/revoke), all using the existing `{ data, meta }` envelope, machine-readable error codes,
`Idempotency-Key` on unsafe writes, and append-only `audit_log` entries for every security event. The web
`sign-in.tsx` loses its role/account/workspace pickers in favor of an email+password form, and a new
Members surface drives the member routes with role-gated affordances.

The approach is additive: existing tables (`accounts`, `workspaces`, `workspace_members`, `nodes`,
`edges`, `audit_log`, `idempotency_keys`) are reused; one migration adds a non-reversible credential
digest column to `accounts` and a durable `sessions` table. No existing route handler signature changes —
they continue to call `requirePrincipal(req)`; only how `req.principal` is produced changes.

## Technical Context

**Language/Version**: TypeScript (strict) on Node.js; ESM throughout the pnpm/Turborepo monorepo.

**Primary Dependencies**: Fastify + `ws` (sync-server); raw `pg` + the hand-written SQL migration runner
(`packages/database/src/migrations.ts`, `migrate.ts`); `@node-rs/argon2` (or `argon2`) for memory-hard
credential + API-key hashing; Node `crypto` (`randomBytes`, `timingSafeEqual`) for token generation and
constant-time comparison; existing domain packages `@novaflow/permissions` (role matrix, `PolicyService`),
`@novaflow/audit` (`AuditService`), `@novaflow/shared-kernel` (`DomainError` taxonomy, envelope),
`@novaflow/api-client` (`AuthProvider`/`authHeaders` bridge), `@novaflow/graph-core` (`ApiKey`/`Invitation`
nodes via `GraphService`). React 19 + Vite + TanStack Query + Zustand (web). bare React Native (mobile,
auth-bridge only this epic). Boundary validation via Fastify JSON-schema (server) and the existing typed
client.

**Storage**: PostgreSQL via raw `pg`. Reused tables unchanged in shape: `accounts`, `workspaces`,
`workspace_members`, `nodes`, `edges`, `audit_log`, `idempotency_keys`. New migration `0004_auth` adds
`accounts.credential_digest text` + `accounts.credential_updated timestamptz`, and a durable `sessions`
table (`id uuid`, `account_id`, `token_digest`, `expires`, `revoked`, `created`, `last_seen`). API keys
and invitations are `nodes` rows (types `ApiKey`, `Invitation`) — no new table — with their digests/tokens
stored only in `properties` as non-reversible hashes. Sessions and rate-limit counters are durable
(Postgres-backed) per the constitution's "durable state is durable" requirement.

**Testing**: Vitest with the existing three projects — `unit`, `integration`, `invariants` (config
`vitest.config.ts`). DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset
(via `packages/database/src/testing/harness.ts`). Adversarial red-team pass required (auth + authz +
idempotency are risky slices per the workflow gates).

**Target Platform**: Linux/Node server (sync-server); modern browsers (web SPA); iOS/Android (bare RN).

**Project Type**: Web service + web app + mobile app in one monorepo (shared-core / thin-shell).

**Performance Goals**: Per-request principal resolution adds ≤ one indexed session lookup + one indexed
membership lookup (both PK/unique-index hits); credential and API-key verification use Argon2id tuned so a
single hash stays in the low tens of milliseconds (acceptable on the auth path, off the hot read path).
Sign-in completes well under the SC-003 30-second budget.

**Constraints**: Never a `500` for bad input (Art. IX) — malformed credentials, unknown scopes, malformed
keys all return typed errors. A `401` triggers at most one client refresh+retry (Art. IX, FR-005).
Constant-time credential/token comparison; uniform error for unknown-vs-wrong (FR-003) and unknown-vs-revoked
key (FR-018). The dev-header stand-in must NOT resolve a principal in production config — gated behind an
explicit `AUTH_DEV_HEADERS=1` flag used only by the existing Vitest suites during transition.

**Scale/Scope**: ~8–10 new `/v1` routes; 1 new package (`@novaflow/auth`); extensions to `permissions`,
`api-client`, sync-server context/guards/app, web sign-in + a new Members surface; 1 DB migration. Scoped
to email+password v1; passkeys/WebAuthn optional and SSO/SCIM deferred to epic 057 — both slot into
`resolvePrincipal` without route changes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| # | Principle | Verdict | How this epic honors it |
|---|-----------|---------|--------------------------|
| II | Multi-tenancy / workspace isolation (NON-NEGOTIABLE) | **PASS** | `resolvePrincipal` binds every request to exactly one `workspaceId` from a verified session+membership or an API key's own workspace. Membership in the active workspace is required (FR-010); API keys are `workspace_id`-scoped `nodes` so a key for A can never reach B (FR-015, edge case "Cross-workspace API key"). Web purges cached data on workspace switch (FR-032, existing `onContextChange`). Invariant: `apps/sync-server/src/api-tenant-scope.invariant.test.ts` is extended to cover key + session principals (SC-008). |
| III | Authorization / RBAC (NON-NEGOTIABLE) | **PASS** | Role loads from `workspace_members` + `roles.ts` matrix, never a header (FR-009, US2). `PolicyService` is unchanged as the engine; member/role routes gate on `member:manage` / `role:manage` and refuse assigning a role above the actor's own authority (FR-021) and demoting/removing the last owner (FR-025). API-key ability = role ∩ scopes, can never escalate beyond its role (FR-016, FR-019). Client role is display-only (FR-030). Invariant: extends `packages/permissions/src/authz.invariant.test.ts` + new `apps/sync-server/src/principal-resolution.invariant.test.ts` (SC-002, SC-007). |
| V | Temporal & append-only (NON-NEGOTIABLE) | **PASS** | Every security event (sign-in success/failure, sign-out, key create/revoke, member add/remove/role-change, invite create/accept) appends to `audit_log` via the existing `AuditService`; the DB triggers (`0002_append_only`) already block UPDATE/DELETE and are reused (FR-029, SC-006). Key/member/invite revocation are new states/ops, never destructive history edits. |
| VI | Idempotency & exactly-once | **PASS** | Unsafe writes (key create, member add/role-change, invite accept) honor `Idempotency-Key` via the existing `registerIdempotency` hook; member uniqueness is enforced by the `(workspace_id, account_id)` PK and invite tokens are single-use, so a retry yields exactly one effect (FR-028, FR-024, SC-010). |
| VII | Sandbox & egress safety | **PASS (not exercised)** | This epic introduces no untrusted/third-party code execution. It is a *precondition* for safely exposing the public `/v1` API and connectors (the keystone) but ships no sandbox surface itself; the workflow-isolation work remains a separate epic. |
| IX | API & error discipline | **PASS** | All new routes use `{ data, meta }`, machine-readable `ErrorCode`s (`UNAUTHORIZED`/`FORBIDDEN`/`VALIDATION_FAILED`/`RATE_LIMITED`/`CONFLICT`), `/v1` versioning, and the existing error→envelope handler so bad input never `500`s (FR-027, FR-017, SC-009). The client does exactly one refresh+retry on `401` via the existing `AuthProvider.refresh` single-flight contract (FR-005). |
| X | Clean / hexagonal architecture | **PASS** | New domain logic (hashing, session/token verification, principal assembly) lives in framework-agnostic `@novaflow/auth` + `@novaflow/permissions` (a `MembershipRepository` port with a `Pg` adapter), not in Fastify handlers. `resolvePrincipal` is the single seam (FR-007); routes keep calling `requirePrincipal(req)` unchanged. The client auth contract stays in `@novaflow/api-client` (`AuthProvider`) and is reused by web + mobile. |
| I | Graph integrity & invariants | **PASS** | API keys and invitations are modeled as `nodes` (no duplication, workspace-scoped), consistent with "nodes/edges are the only model." Each feature names ≥1 invariant test (see tasks): no-escalation, tenant-isolation-under-key, last-owner-protection, single-use-invite. |
| IV / VIII | CRDT correctness / Privacy & E2EE | **N/A** | No collaborative content or E2EE surface is added; credential PII erasure remains the GDPR epic's crypto-shred responsibility (it must not delete append-only audit rows). |

No deviations require Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/041-identity-access-apikeys/
├── spec.md              # Feature specification (already written)
├── plan.md              # This file (/speckit.plan output)
├── research.md          # Phase 0 — Argon2id params, session transport (cookie vs bearer), rate-limit store
├── data-model.md        # Phase 1 — Account/Session/Membership/ApiKey/Invitation/Principal + audit actions
├── quickstart.md        # Phase 1 — register → sign-in → create key → invite → accept walkthrough
├── contracts/           # Phase 1 — JSON-schemas for auth/members/api-keys routes (request+envelope)
└── tasks.md             # Phase 2 — /speckit.tasks output (NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
packages/auth/                              # NEW package @novaflow/auth (domain, framework-agnostic)
├── package.json
├── src/
│   ├── index.ts                            # barrel: hashing, sessions, api-keys, invites, resolvePrincipal core
│   ├── credentials.ts                      # Argon2id hash/verify (constant-time), uniform failure
│   ├── credentials.unit.test.ts
│   ├── sessions.ts                         # opaque token mint + digest + verify + expiry/revoke (PgSessionStore port+adapter)
│   ├── sessions.integration.test.ts        # DB-backed: issue → verify → expire → revoke (skips w/o TEST_DATABASE_URL)
│   ├── api-keys.ts                          # key mint (prefix+secret), digest, scope validation vs Action union
│   ├── api-keys.invariant.test.ts          # INVARIANT: effective ability = role ∩ scopes, never escalates (SC-002)
│   ├── invitations.ts                      # single-use email-bound token mint/verify/consume
│   ├── invitations.invariant.test.ts       # INVARIANT: invite is single-use + email-bound (edge cases)
│   ├── rate-limit.ts                        # PgAttemptCounter port+adapter for sign-in/key brute-force (FR-008)
│   └── resolve.ts                           # pure assembly: (session|key) + membership/role → Principal
│
packages/permissions/src/
├── roles.ts                                # REUSED unchanged (Role, Action, MIN_ROLE, can/atLeast)
├── policy.ts                               # REUSED — PolicyService is the authz engine; add helper: highestAssignableRole(actorRole)
├── membership-repo.ts                      # NEW port: MembershipRepository.getRole(workspaceId, accountId)
├── pg-membership-repo.ts                   # NEW adapter: reads workspace_members (the table is queried at last)
├── pg-membership-repo.integration.test.ts  # DB-backed role lookup + multi-workspace
├── authz.invariant.test.ts                 # EXTENDED — no-escalation across resolved principals (SC-007)
└── index.ts                                # export new port/adapter + helper
│
packages/api-client/src/
├── auth.ts                                 # EXTENDED — bearer/session token path; deprecate header stamping behind a flag
├── auth.invariant.test.ts                  # EXTENDED — refresh-once still holds with real token refresh (FR-005)
└── types.ts                                # EXTENDED — Member, ApiKey, Invitation, Session DTOs
│
apps/sync-server/src/
├── app.ts                                  # CHANGED — replace x-* header onRequest hook with resolvePrincipal seam (FR-006,007)
├── context.ts                              # CHANGED — Principal role typed to Role; doc the new seam contract
├── guards.ts                               # REUSED — requirePrincipal/policyPrincipal unchanged
├── resolve-principal.ts                    # NEW — wires @novaflow/auth + PgMembershipRepository into the seam
├── routes-auth.ts                          # NEW — POST /v1/auth/register|login|logout|refresh; GET /v1/auth/me
├── routes-members.ts                       # NEW — GET/PATCH/DELETE /v1/workspaces/:id/members; POST invites + accept
├── routes-api-keys.ts                      # NEW — POST/GET/DELETE /v1/workspaces/:id/api-keys
├── routes.ts                               # CHANGED — register the three new route modules; create ApiKey/Invitation nodes via graph
├── auth-routes.integration.test.ts         # NEW — register/login/logout/refresh + 401 paths + rate-limit 429
├── members-routes.integration.test.ts      # NEW — list/role-change/remove/invite/accept + 403 gates + last-owner
├── api-keys-routes.integration.test.ts     # NEW — create-once-secret, scope-deny, revoke-then-401
├── principal-resolution.invariant.test.ts  # NEW INVARIANT — header alone resolves NO principal (SC-001)
└── api-tenant-scope.invariant.test.ts      # EXTENDED — key/session principal can't cross workspaces (SC-008)
│
packages/database/src/
├── migrations.ts                           # CHANGED — append { name: '0004_auth', sql: AUTH } (credential_digest + sessions)
└── schema.ts                               # CHANGED — add 'sessions' to TABLES + TRUNCATE_ORDER (for harness reset)
│
apps/web/src/
├── components/sign-in.tsx                  # CHANGED — email+password form; REMOVE role/account/workspace pickers (FR-030)
├── components/sign-in.unit.test.tsx        # NEW — asserts zero role-selection controls (SC-003)
├── components/members-view.tsx             # NEW — Members surface: list/role-change/remove/invite, role-gated (FR-031)
├── components/members-view.unit.test.tsx   # NEW — affordances hidden below required role
├── components/api-keys-view.tsx            # NEW — create (show secret once) / list / revoke
├── store/session.ts                        # CHANGED — real login/logout/refresh; role from server, not user-picked
├── store/session.invariant.test.ts         # EXTENDED — workspace switch still purges cache (Art. II, FR-032)
└── lib/runtime.ts                          # CHANGED — wire AuthProvider.refresh to the /v1/auth/refresh endpoint
│
apps/mobile/src/                            # MINIMAL — adopt the shared AuthProvider token path (no new screens this epic)
```

**Structure Decision**: Web-service + web-app + mobile monorepo (already established). The HOW is split
across a new framework-agnostic domain package (`@novaflow/auth`) plus a `MembershipRepository`
port/adapter in `@novaflow/permissions`, keeping Fastify handlers thin and the credential mechanism
swappable behind `resolvePrincipal` (Art. X). API keys and invitations reuse the `nodes` table (Art. I/II)
rather than new tables; only sessions and the credential digest need DDL (migration `0004_auth`). All new
client logic lives in shared packages (`api-client`, store helpers) and is reused by web and mobile.

## Complexity Tracking

> No constitutional deviations. This epic is additive and reuses existing seams (`resolvePrincipal` point,
> `PolicyService`, `AuditService`, `registerIdempotency`, the role matrix, and the `nodes`/`audit_log`/
> `idempotency_keys` tables). No table is dropped or reshaped; the dev-header path is retained only behind
> an explicit test/dev flag during transition. Section intentionally empty.
