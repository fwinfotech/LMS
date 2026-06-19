# Tasks: Auth, Identity & Authorization

**Feature ID:** `008-auth-identity-authorization` · plan: `specs/008-auth-identity-authorization/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. Reflects what was ACTUALLY built.

## Phase 1 — Setup
- [x] T001 [setup] Create `apps/api/src/modules/auth` with clean layers (domain / application /
  infrastructure / presentation) and `auth.module.ts` + `auth.tokens.ts` (DI tokens for
  hasher / token-service / repositories / entitlement port).

## Phase 2 — Schema & data model
- [x] T010 [schema] Prisma models `Account` (`@@unique([tenantId, email])`, status/role/lockout/
  passwordChangedAt), `Session` (familyId, currentJti, device, ip, expiresAt/revokedAt;
  `@@index([tenantId, accountId])`, `@@index([familyId])`), `VerificationChallenge` (type, tokenHash,
  expiresAt, usedAt; `@@index([tenantId, accountId, type])`); update test-harness TRUNCATE list.
- [x] T011 [test] Schema/tenant invariant test — unique email per tenant; no cross-tenant account/
  session access (`no-cross-tenant-auth.invariant.test.ts`). [SEC]

## Phase 3 — Domain (pure)
- [x] T020 [domain] `Account` aggregate (register/verifyEmail/assertActive/assertNotLocked/
  recordFailedLogin (5→lock 60s)/recordSuccessfulLogin/changePassword/assignRole/deactivate/activate;
  emits AccountRegistered/Verified/PasswordChanged/RoleChanged events). [AUTH]
- [x] T021 [domain] `EmailAddress` VO (normalize + format-validate) + `assertPasswordStrength`
  policy (≥10 chars, letters + digits). [AUTH]
- [x] T022 [domain] `role.ts` — ROLES + RANK + `atLeast`/`rankOf`/`isRole`; `errors.ts` taxonomy
  (InvalidCredentials/EmailTaken/AccountNotVerified/AccountLocked/InvalidToken/Forbidden/AccountNotFound)
  mapped to kinds unauthorized/conflict/forbidden/rate_limited/not_found; `ports.ts` repository +
  hasher + token + entitlement ports. [AUTH][SEC]
- [x] T023 [test] Domain unit tests — lockout state machine, verify/active gating, password/role
  changes, email VO + password policy, role ranks (13 domain unit tests). [AUTH]

## Phase 4 — Application (use cases)
- [x] T030 [app] `AuthService` — register / verifyEmail / login (timing-equalized for missing accounts) /
  refresh (rotate + detect reuse → revoke family) / logout / listSessions / revokeSession /
  revokeAllSessions / forgotPassword (enumeration-safe) / resetPassword (revoke all sessions) /
  assignRole (revoke target's sessions) / createInvitedAccount / setMemberStatus. [AUTH][SEC]
- [x] T031 [app] `PolicyService` — canManageRole / canManageMembers / canManageResource (instructor =
  own) / canAccessEnrolled (learner = enrolled); `EntitlementRegistry` + default-allow. [SEC]
- [x] T032 [test] Use-case + policy unit tests (clock injected; deterministic) — covered under T023
  domain suite + integration; RBAC + ownership decisions, default-allow entitlement.

## Phase 5 — Infrastructure (adapters)
- [x] T040 [infra] Prisma account/session/challenge repositories (events → outbox in the same tx);
  `argon2id` hasher adapter (`@node-rs/argon2`); JWT token service (access 15m + refresh 30d, env
  secrets w/ dev defaults); default-allow `EntitlementPort` adapter. [AUTH][SEC]
- [x] T041 [test] Integration tests against local Postgres — register→verify→login→refresh chain;
  reuse-detection revoking a family; session revocation; password-reset family revocation; role-change
  session revocation; audit writes (8 integration tests). [AUTH][SEC]

## Phase 6 — Presentation
- [x] T050 [api] `AuthController` (/v1/auth: register/verify-email/login/refresh/logout/forgot-password/
  reset-password/sessions GET/DELETE/revoke-all) with rate-limit decorators + X-Org-Id requirement (422
  if absent); `AdminRolesController` (PUT /v1/admin/members/:accountId/role, `@Audit`); `JwtAuthGuard` +
  `@CurrentUser`; class-validator DTOs; OpenAPI tags. [AUTH][SEC]
- [x] T051 [test] Contract/e2e — live-verified end-to-end over HTTP (register→verify→login→refresh→
  reuse-revokes-family; 401/403/422 gating).

## Phase 7 — Wire & cross-module
- [x] T060 [wire] Register `AuthModule`; **export `AuthService`** (consumed by 010 users/people-mgmt) and
  `PolicyService` + `ENTITLEMENT` token (consumed by 011/012/015/018/029); `EntitlementRegistry` lets
  029 billing register the real resolver at runtime (no inverted dependency).

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [x] INV-1 **Tenant isolation:** an account/session in one organization is never readable or actionable
  from another; email uniqueness is per-tenant (`no-cross-tenant-auth.invariant.test.ts`).
- [x] INV-2 **Deny-without-authorized-role / ownership:** an instructor cannot manage a course they do
  not own; a learner cannot access content they are not enrolled in; refusals leak nothing.
- [x] INV-3 **Refresh-token reuse-detection:** replay of a rotated-away refresh token revokes the entire
  token family.
- [x] INV-4 **Credential/role-change session revocation:** password reset/change AND role change end
  100% of the affected account's existing sessions.
