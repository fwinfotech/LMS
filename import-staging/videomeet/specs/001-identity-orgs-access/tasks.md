# Tasks: Identity, Organizations & Access Control

**Input**: Design documents from `specs/001-identity-orgs-access/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md) (R1–R15), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `001-identity-orgs-access`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering
every acceptance criterion non-optional, and auth is a named critical path requiring the
highest coverage. The template's "tests optional" rule is overridden (recorded in
Clarifications below). Within each user-story phase, API test tasks come first and MUST fail
before the implementation tasks make them pass.

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an
independently implementable, independently testable increment. Per the feature's tasks note:
auth + RBAC guards are sequenced first (Foundational), and MFA (US4), domain restrictions
(US5), and tenant isolation (T052) are **critical-path with required tests**.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit
  OpenAPI + regenerate `@repo/api-client` → frontend tasks. Each story phase repeats this
  sequence so stories stay independently deliverable.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install the feature's new dependencies and environment scaffolding. No
behavior changes.

- [X] T001 Install backend auth dependencies — run `pnpm --filter @repo/api add jose otpauth @noble/hashes` (updates `apps/api/package.json`; all pure-JS, no native builds per research R4/R5 and the pnpm 11 `allowBuilds` constraint)
- [X] T002 [P] Add `openapi-msw` as a devDependency to `apps/web/package.json` and `apps/admin/package.json` (`pnpm --filter @repo/web --filter @repo/admin add -D openapi-msw`) for contract-typed MSW handlers (research R14, Article XX)
- [X] T003 [P] Create `apps/api/.env.example` documenting every new env var: `DATABASE_URL`, `JWT_SECRET` (32+ bytes base64), `MFA_ENC_KEY` (32 bytes base64, AES-256-GCM key — research R4), `EMAIL_TRANSPORT=dev`, `ACCESS_TOKEN_TTL_MIN=15`, `REFRESH_IDLE_DAYS=7`, `REFRESH_ABSOLUTE_DAYS=30`, `TERMS_CURRENT_VERSION` (per quickstart.md Prerequisites)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, shared RBAC/password policy, audit + email ports, auth core
(signup/verify/signin/sessions), and the default-deny guard chain. Per the feature's tasks
note this blocks **everything** downstream — no user story can start until this phase is
complete.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T004 Add the 6 enums (`OrgRole`, `MembershipStatus`, `InvitationStatus`, `VerificationPurpose`, `MfaState`, `AuditActorType`) and 12 models (`Account`, `Session`, `VerificationToken`, `MfaRecoveryCode`, `TermsAcceptance`, `Organization`, `Membership`, `Invitation`, `OrganizationDomain`, `GuestJoinAuthorization`, `GuestIdentity`, `AuditEvent`) to `packages/database/prisma/schema.prisma` exactly per data-model.md (additive only — `ServiceHealth` untouched; all indexes/relations as specified)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name identity_orgs_access --create-only`, append the two raw partial unique indexes (`membership_one_active_per_account`, `invitation_one_pending_per_email_org` — research R13) to the generated `packages/database/prisma/migrations/<ts>_identity_orgs_access/migration.sql`, then apply (`pnpm db:migrate:dev`) and regenerate the client (`pnpm db:generate`) (depends on T004)
- [X] T006 [P] Mirror the two partial unique index statements append-only into new file `packages/database/prisma/migrations-extra/identity_constraints.sql` per Article XVI (data-model.md Migration plan step 3)
- [X] T007 Implement the tenant-scoping Prisma client extension `createTenantClient(prisma, organizationId)` in new file `packages/database/src/tenant.ts` (injects `organizationId` into every where/data clause for `Membership`, `Invitation`, `OrganizationDomain`, `GuestJoinAuthorization`, `GuestIdentity`, `AuditEvent`; throws on cross-org addressing — research R9, Article VII) and re-export it plus the new model types from `packages/database/src/index.ts` (depends on T005)
- [X] T008 [P] Unit tests for the tenant extension in `packages/database/src/tenant.test.ts`: org id injected on reads/writes for every tenant-owned model; addressing another org throws; account-owned models unaffected (depends on T007)

### Shared packages (`packages/shared`)

- [X] T009 [P] Create `packages/shared/src/rbac.ts`: `Permission` string-literal union (`'org:settings:read'`, `'org:settings:update'`, `'org:domains:manage'`, `'member:read'`, `'member:role:update'`, `'member:role:update:privileged'`, `'member:revoke'`, `'member:revoke:privileged'`, `'member:mfa:reset'`, `'member:password:force-reset'`, `'invitation:create'`, `'invitation:create:privileged'`, `'invitation:read'`, `'invitation:revoke'`, `'guest_authorization:create'`, `'guest_authorization:revoke'`, `'guest_identity:read'`, `'audit:read'`, `'billing:manage'`), `ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>>` encoding every FR-017 cell, and `PRIVILEGED_PERMISSIONS` set (Owner/Admin rows that are MFA-gated per FR-028) — research R1
- [X] T010 [P] Create `packages/shared/src/password-policy.ts`: shared Zod schema for FR-002 (min 12 / max 128 chars, no composition rules) with typed violation reasons (`too_short` | `too_long` | `compromised`) so API DTOs and web/admin forms validate identically (research R5)
- [X] T011 [P] Extend `packages/shared/src/brand.ts` with `InvitationId`, `MembershipId`, `GuestIdentityId`, `AccountId`, `SessionId` brands + `to*` constructors (plan structure)
- [X] T012 Export `rbac`, `password-policy`, and the new brands from `packages/shared/src/index.ts` (depends on T009, T010, T011 — single shared file)
- [X] T013 [P] Matrix-encoding test in `packages/shared/src/rbac.test.ts`: assert every FR-017 row×role cell against `ROLE_PERMISSIONS` (✓ = present, blank = absent), AUDITOR holds zero mutating permissions (FR-014), `PRIVILEGED_PERMISSIONS` covers exactly the Owner/Admin-only rows (depends on T012)
- [X] T014 [P] Password-policy schema tests in `packages/shared/src/password-policy.test.ts`: 11 chars rejected `too_short`, 129 rejected `too_long`, 12 and 128 accepted, reason codes stable (depends on T012)

### API foundation (`apps/api`)

- [X] T015 [P] Create `apps/api/src/config/env.ts`: Zod-validated env loader (`JWT_SECRET`, `MFA_ENC_KEY`, `EMAIL_TRANSPORT`, token TTLs, `TERMS_CURRENT_VERSION`) failing fast on boot with clear messages (Article XVII boundary validation)
- [X] T016 [P] Create `apps/api/src/common/error-codes.ts` (the full stable code catalog from contracts/README.md) and `apps/api/src/common/http-exception.filter.ts` (global filter emitting the binding error envelope `{ statusCode, code, message, correlationId, details }`; 429 adds `Retry-After`)
- [X] T017 [P] Create `apps/api/src/common/decorators/public.decorator.ts` (`@Public()`) and `apps/api/src/common/decorators/current-actor.decorator.ts` (`@CurrentActor()` exposing accountId/sessionId/membership resolved by the guards)
- [X] T018 Create AuditModule (write side) in `apps/api/src/audit/`: `audit.module.ts`, `identity-access-events.ts` (typed event constructors for the full FR-040 action catalog from data-model.md — constructors structurally exclude credentials/secrets/tokens/session ids per FR-043), `audit-events.repository.ts` (create + read ONLY — append-only by convention, research R10, recorded Article XIV exception), `audit-recorder.service.ts` (`AuditRecorder.record()` port, joins the caller's transaction where one exists, correlation id from `x-correlation-id` middleware — Article XIII; constructors stamp the actor's/target's ACTIVE-membership `organizationId` so member identity events (lockout, password, MFA) appear in US7's org-scoped history — `organizationId` null only when no active membership exists, per data-model.md AuditEvent) (depends on T005, T007)
- [X] T019 [P] Create EmailModule in `apps/api/src/email/`: `email.port.ts` (`sendInvitation`, `sendVerification`, `sendPasswordReset`, `sendLockoutNotice`, `sendSecurityNotice`), `dev-mailbox.adapter.ts` (in-memory capture, logs `{ template, to }` metadata only — no tokens in logs, FR-043), `smtp.adapter.ts` (env-wired stub, NO live sends — standing decision), `dev-mailbox.controller.ts` (`GET /dev/mailbox`, registered only when `NODE_ENV=development` per quickstart.md), `email.module.ts` (research R11)
- [X] T020 Create `apps/api/src/auth/token.service.ts`: jose HS256 JWTs with distinct `purpose` claims (`access` {sub, sid, 15 min}, `mfa_challenge` {5 min}, `guest_join`, `guest_session`) so tokens can never be replayed across flows; NO role/org claims in access tokens (research R7, R15) (depends on T015)
- [X] T021 [P] Create `apps/api/src/auth/password.service.ts` (argon2id via `@noble/hashes/argon2`, m=19456 KiB t=2 p=1, PHC-encoded — **recorded KDF choice: argon2id pure-JS; scrypt fallback documented in research R5**; policy via `@repo/shared` password-policy), `apps/api/src/auth/password-breach.port.ts`, and `apps/api/src/auth/breach/bundled-breach-list.adapter.ts` (offline SHA-1 top-list set, deterministic for tests; HIBP range-API adapter left as documented env-gated stub) (depends on T012)
- [X] T022 [P] Create `apps/api/src/auth/lockout.service.ts`: FR-003 — `failedSignInCount`/`lockedUntil` on Account, 5 consecutive failures (password OR MFA step — research assumption 4) → 15-min lock, 429 `ACCOUNT_LOCKED` + `Retry-After`, success resets counter, lockout audited + holder notified via EmailPort (depends on T018, T019)
- [X] T023 Create `apps/api/src/auth/session.service.ts`: FR-005/R7 — create session (refresh token 256-bit random, SHA-256 hash at rest), atomic rotation on refresh, reuse-of-rotated-token revokes the whole session (`reuse_detected`, audited), idle 7 d / absolute 30 d expiry, individual + bulk revocation with reasons (depends on T018, T020)
- [X] T024 Create AuthModule core endpoints in `apps/api/src/auth/auth.module.ts`, `auth.controller.ts`, `auth.service.ts`, `dto/` per contracts/auth.md: `POST /auth/signup` (FR-001/FR-041 — account + TermsAcceptance in one transaction, verification email, 409 `EMAIL_ALREADY_REGISTERED`, password policy 400s), `POST /auth/verify-email` (single-use 24 h token, 409 `TOKEN_ALREADY_USED`/`TOKEN_EXPIRED`), `POST /auth/verify-email/resend` (202 always — no enumeration), `POST /auth/signin` (lockout-aware; returns TokenPair, or `{status:"mfa_required", mfaToken}` when enrolled — challenge endpoint itself lands in US4; refresh cookie `httpOnly; Secure; SameSite=Strict; path=/auth/refresh`), `POST /auth/refresh` (rotation), `POST /auth/signout` (204); all audit events per contract (depends on T016–T023)
- [X] T025 Create global `AuthGuard` in `apps/api/src/auth/guards/auth.guard.ts`: verifies access JWT then loads session + account + ACTIVE membership from Postgres on EVERY request (DB-authoritative — what makes FR-011/FR-016 immediate); `@Public()` bypass for the enumerated public routes only (research R7/R8) (depends on T020, T023)
- [X] T026 Create RbacModule in `apps/api/src/rbac/`: `permissions.guard.ts` (global, after AuthGuard), `require-permission.decorator.ts` (`@RequirePermission('invitation:create')`), `org-scoped.decorator.ts` (`@OrgScoped()` binding `:orgId`), `tenant-prisma.service.ts` (request-scoped wrapper building `createTenantClient` from the resolved org). Behavior: checks `ROLE_PERMISSIONS`; **default-deny** — an authenticated non-`@Public` route with no permission metadata → 403; MFA gate — privileged permissions blocked `403 MFA_ENROLLMENT_REQUIRED` until the Owner/Admin actor has `mfaState=ENABLED` (FR-028); every denial emits `access.denied` with actor/permission/target/correlationId before the 403 leaves (FR-013, research R8); cross-tenant ids surface as 404 (FR-010) (depends on T012, T018, T025)
- [X] T027 Create AccountsModule minimal slice in `apps/api/src/accounts/accounts.module.ts`, `accounts.controller.ts`, `accounts.service.ts`: `GET /me` (account + active membership view, contracts/account.md) — remaining `/me` endpoints arrive with US4/US6/Polish (depends on T025)
- [X] T028 Register everything in `apps/api/src/app.module.ts` + `apps/api/src/main.ts`: feature modules, `APP_GUARD` order AuthGuard → PermissionsGuard, global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`), global exception filter, `ScheduleModule.forRoot()`, pino redaction paths extended for password/token/secret/recovery-code fields (Article XIII, FR-043); keep existing correlation-id middleware wiring (depends on T024–T027)
- [X] T029 Foundational integration test `apps/api/test/auth-core.spec.ts`: signup → verify → signin → `GET /me` happy path; signup 409 on duplicate email (case-insensitive); verify-email reuse → 409 `TOKEN_ALREADY_USED`; refresh rotates (old refresh token → 401, session revoked on reuse + `session.reuse_detected` audited); signout 204; forgot/resend endpoints return 202 with no enumeration signal; `account.created`/`terms.accepted`/`account.email_verified`/`account.signin_succeeded` audit rows written (FR-001, FR-005, FR-006, FR-041) (depends on T028)
- [X] T030 [P] Foundational integration test `apps/api/test/default-deny.spec.ts`: a probe route registered without permission metadata → 403 + `access.denied` audit event (US2-AS5 mechanism); `@Public` routes reachable unauthenticated; org route without membership → 403; foreign `:orgId` → 404 (depends on T028)

**Checkpoint**: Auth core + guard chain green — user-story phases can begin.

---

## Phase 3: User Story 1 — Owner creates an organization and invites the team (Priority: P1) 🎯 MVP

**Goal**: Sign-up → org creation (creator = Owner) → role-carrying email invitations →
acceptance lands the invitee in the org with exactly the granted role; full lifecycle
(pending/accepted/expired/revoked/superseded) audited.

**Independent Test** (spec): sign up a fresh account, create an organization, send an invite
per role, accept each from a clean account — a working multi-role organization results.

**Sequencing note (recorded decision 11)**: FR-028's MFA gate ships in Foundational (T026)
and applies to invitation creation, but the enrollment endpoints land in US4. Story suites
that need privileged actors before Phase 6 (US1/US2/US5/US7) arrange them by seeding
`mfaState=ENABLED` directly at the database layer in test setup — the gate's own behavior
(blocked-until-enrolled) is proven by T030/T050/T069. The manual quickstart flow enrolls via
US4 first.

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T031 [P] [US1] Integration test `apps/api/test/us1-org-creation.spec.ts` — **US1-AS1**: signup + compliant password + verify + `POST /orgs` → org exists, creator holds OWNER membership, `org.created` + membership audit events present; unverified account → 403 `EMAIL_NOT_VERIFIED`; second org while member → 409 `ALREADY_IN_ORGANIZATION` (FR-007/FR-008)
- [X] T032 [P] [US1] Integration test `apps/api/test/us1-invitation-lifecycle.spec.ts` — **US1-AS2**: invite creates PENDING row recording inviter/email/role/createdAt + DevMailbox message + `invitation.created`; **US1-AS4**: revoke → unusable + `invitation.revoked` (actor/target/timestamp); **US1-AS5**: expired invite → acceptance refused 409 `INVITATION_EXPIRED`, sweeper transitions PENDING→EXPIRED idempotently + `invitation.expired`; edge cases: re-invite supersedes prior PENDING (one live invite per email per org — partial index), `invitationValidityDays` honored and validated 1–30, revoking the inviter's privileges does NOT invalidate their pending invites (FR-018, FR-020, FR-021, FR-023)
- [X] T033 [P] [US1] Integration test `apps/api/test/us1-invitation-acceptance.spec.ts` — **US1-AS3**: invitee signs up with invited address, accepts → ACTIVE membership with exactly the granted role + `invitation.accepted` (who/when/role); **US1-AS6**: account already in another org → 409 `ALREADY_IN_ORGANIZATION`, told to leave first, NO partial membership row; 403 `INVITATION_EMAIL_MISMATCH` from a different account; 403 `EMAIL_NOT_VERIFIED`; expiry re-checked at the acceptance instant (use-time authoritative, research R12); every refusal emits `invitation.acceptance_refused` with the specific reason (FR-019, FR-022, FR-023, C2)

### Backend implementation for User Story 1

- [X] T034 [US1] Create OrganizationsModule in `apps/api/src/organizations/organizations.module.ts`, `organizations.controller.ts`, `organizations.service.ts`, `dto/`: `POST /orgs` (verified-email gate, single-active-org 409, org + OWNER membership in one transaction, audits `org.created`), `GET /orgs/:orgId` (`org:settings:read`), `PATCH /orgs/:orgId` (`org:settings:update`, privileged; `invitationValidityDays` 1–30; audits `org.settings_updated` old/new) per contracts/organizations.md
- [X] T035 [US1] Create InvitationsModule org-scoped endpoints in `apps/api/src/invitations/invitations.module.ts`, `invitations.controller.ts`, `invitations.service.ts`, `dto/`: `POST /orgs/:orgId/invitations` (`invitation:create` privileged; OWNER/ADMIN target roles require `invitation:create:privileged`; supersedes prior PENDING for the address; expiry = now + org validity; raw token only in the emailed link, SHA-256 hash at rest; dispatches via EmailPort; audits `invitation.created`/`invitation.superseded`), `GET /orgs/:orgId/invitations` (`invitation:read`, status/email filters, cursor pagination), `DELETE /orgs/:orgId/invitations/:invitationId` (`invitation:revoke`, 409 `INVITATION_NOT_PENDING` on terminal states) per contracts/invitations.md (depends on T034)
- [X] T036 [US1] Add public preview + acceptance to `apps/api/src/invitations/invitation-acceptance.controller.ts`: `GET /invitations/:token` (Public — org name/role/email/expiry; 409 with terminal-status codes), `POST /invitations/:token/accept` (Authenticated — single transaction re-validating status, expiry instant, email match, verified email, single-active-org; creates ACTIVE membership with provenance `invitationId`; audits `invitation.accepted` / `invitation.acceptance_refused`; domain re-validation slot wired but unrestricted until US5) (depends on T035)
- [X] T037 [US1] Create invitation expiry sweeper `apps/api/src/invitations/invitation-expiry.sweeper.ts`: `@nestjs/schedule` cron every 5 min, claims due PENDING rows with `SELECT … FOR UPDATE SKIP LOCKED`, transitions to EXPIRED, one idempotent `invitation.expired` audit event per transition; logs a structured heartbeat (sweeper name, run timestamp, rows transitioned) on every run so a missed tick is detectable (research R12, Article X health-monitored) (depends on T035)

### API client regeneration (after US1 backend)

- [X] T038 [US1] Regenerate the typed client: `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T034–T037)

### Frontend for User Story 1 (after T038)

- [X] T039 [US1] Web auth foundation: `apps/web/src/hooks/use-auth.ts` (access token in memory, refresh-on-401 via cookie, TanStack Query over `@repo/api-client` only) and `apps/web/src/test/msw.ts` (openapi-msw typed handler layer over the generated schema — single mock layer, Article XX)
- [X] T040 [P] [US1] Web sign-up page `apps/web/src/pages/auth/signup.tsx`: RHF + shared password-policy Zod resolver, terms-version acceptance, typed `PASSWORD_POLICY_VIOLATION` reasons, WCAG 2.2 AA labels/focus order (depends on T039)
- [X] T041 [P] [US1] Web verify-email + sign-in pages `apps/web/src/pages/auth/verify-email.tsx` (token from link, used/expired states) and `apps/web/src/pages/auth/signin.tsx` (TokenPair path; `mfa_required` branch routes to the US4 challenge page — placeholder until T078) (depends on T039)
- [X] T042 [P] [US1] Web organization-create page `apps/web/src/pages/org/create.tsx` (post-signin; typed `EMAIL_NOT_VERIFIED` / `ALREADY_IN_ORGANIZATION` states) (depends on T039)
- [X] T043 [P] [US1] Web invitation-accept page `apps/web/src/pages/invite/accept.tsx`: preview via `GET /invitations/:token`, accept flow, typed states for expired / revoked / email-mismatch / already-in-organization (US1-AS5/AS6 surfaces) (depends on T039)
- [X] T044 [US1] Wire web routes in `apps/web/src/app.tsx` and add all US1 i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` (no hardcoded strings — constitution cross-cutting) (depends on T040–T043)
- [X] T045 [US1] Web component tests `apps/web/src/pages/auth/signup.test.tsx` (policy reasons rendered, submit happy path via MSW) and `apps/web/src/pages/invite/accept.test.tsx` (success / expired / mismatch / already-in-org states via typed MSW handlers) (depends on T044)
- [X] T046 [US1] Admin auth foundation: `apps/admin/src/pages/auth/signin.tsx`, `apps/admin/src/hooks/use-auth.ts`, `apps/admin/src/test/msw.ts` (same patterns as web — recorded decision: the admin SPA needs its own sign-in surface) (depends on T038)
- [X] T047 [P] [US1] Admin invitations page `apps/admin/src/pages/invitations/index.tsx`: create (email + role picker honoring the matrix — Admin cannot pick OWNER/ADMIN), list with status filter + pagination, revoke with confirm; typed 403 (`PERMISSION_DENIED`/`MFA_ENROLLMENT_REQUIRED`) and 409 states (depends on T046)
- [X] T048 [US1] Wire admin routes in `apps/admin/src/app.tsx` + US1 keys in `apps/admin/src/locales/en.ts` and `apps/admin/src/locales/hi.ts` (depends on T046, T047)
- [X] T049 [US1] Admin invitations component tests `apps/admin/src/pages/invitations/invitations.test.tsx` (list/create/revoke; MFA-gate 403 rendered as enrollment prompt) (depends on T048)

**Checkpoint**: US1 fully functional — a multi-role organization can be assembled end-to-end.

---

## Phase 4: User Story 2 — Role-based access control with strict scoping (Priority: P1)

**Goal**: Every action evaluated against the actor's role with default-deny; denials audited;
role changes/revocations effective immediately including active sessions; org-wide visibility
for Admin/Owner/Auditor, Auditor structurally read-only.

**Independent Test** (spec): one member per role in one org; exercise every cell of the
FR-017 matrix — allowed actions succeed, disallowed are denied and logged.

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T050 [P] [US2] **Exhaustive RBAC matrix suite** `apps/api/test/rbac-matrix.spec.ts` (CRITICAL PATH, SC-003): for every FR-017 role×capability cell across every 001 endpoint — allowed cells → 2xx, denied cells → 403 `PERMISSION_DENIED` AND an `access.denied` audit event with actor/action/target/timestamp; covers **US2-AS1** (out-of-role denial recorded), **US2-AS4** (Admin sees org-wide config/members/invites/events), **US2-AS5** (uncovered situation → default-deny), and the Host own-scope cells reachable in 001 (guest authorizations/identities by own `meetingRef` — full meeting scoping arrives with feature 002 per FR-015)
- [X] T051 [P] [US2] Auditor write-attempt suite `apps/api/test/auditor-write-attempts.spec.ts` (SC-010 write half): every state-changing 001 route invoked as AUDITOR → 403 + audit, zero state changes (verify by re-reading), `/me/**` self-service carve-out still works for the Auditor (**US2-AS2**, FR-014)
- [X] T052 [P] [US2] **Tenant isolation suite** `apps/api/test/tenant-isolation.spec.ts` (CRITICAL PATH, SC-004): two orgs seeded; every list/lookup/search surface (members, invitations incl. email filter, domains, guest authorizations/identities, audit events, role/revoke/MFA-reset by foreign id) returns 404/empty for foreign resources — cross-tenant ids indistinguishable from nonexistent (FR-010, research R9; also proves US7-AS5)
- [X] T053 [P] [US2] Integration test `apps/api/test/us2-role-change-revocation.spec.ts` — **US2-AS6**: role change effective on the target's very next request with the SAME access token (no re-login) + `membership.role_changed` audit with actor/target/old/new; 409 `LAST_OWNER` on demoting/revoking the sole Owner (FR-009); self-targeting guards; concurrent role changes → last-write-wins with BOTH changes audited (spec edge case); revocation → 204, target's sessions terminated in-transaction and next request 401 (FR-011); `membership.left` self-exit honoring LAST_OWNER

### Backend implementation for User Story 2

- [X] T054 [US2] Create MembershipsModule in `apps/api/src/memberships/memberships.module.ts`, `memberships.controller.ts`, `memberships.service.ts`, `dto/`: `GET /orgs/:orgId/members` (`member:read` — Owner/Admin/Host/Assistant/Auditor; status filter, cursor pagination, `MembershipView` with `mfaEnabled`) per contracts/organizations.md
- [X] T055 [US2] Role change `PATCH /orgs/:orgId/members/:membershipId/role` in `apps/api/src/memberships/`: `member:role:update` (privileged); granting/demoting OWNER/ADMIN requires `member:role:update:privileged` (Owner only); transaction counts remaining ACTIVE Owners `FOR UPDATE` → 409 `LAST_OWNER`; immediate effect (DB-authoritative guard); audits old/new role; last-write-wins concurrency (depends on T054)
- [X] T056 [US2] Revocation + self-exit in `apps/api/src/memberships/`: `DELETE /orgs/:orgId/members/:membershipId` (`member:revoke`, privileged split for OWNER/ADMIN targets; revokes target's sessions in the same transaction — FR-011; audits `membership.revoked` with role held), `POST /orgs/:orgId/members/me/leave` (self, 409 `LAST_OWNER`; audits `membership.left`) (depends on T055)

### API client regeneration (after US2 backend)

- [X] T057 [US2] Regenerate `@repo/api-client` (`pnpm --filter @repo/api-client generate`), commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T054–T056)

### Frontend for User Story 2 (after T057)

- [X] T058 [P] [US2] Admin members directory page `apps/admin/src/pages/members/index.tsx`: roster with role/status/MFA badges, status filter, pagination (Participant-facing 403 rendered as typed not-permitted state)
- [X] T059 [P] [US2] Admin member detail with role editor + revoke `apps/admin/src/pages/members/member-detail.tsx`: role change honoring matrix (Admin cannot touch Owner/Admin), revoke with confirm, typed 409 `LAST_OWNER` and 403 states; MFA-reset/forced-reset actions arrive in US4/US6
- [X] T060 [US2] Wire admin member routes in `apps/admin/src/app.tsx` + US2 keys in `apps/admin/src/locales/en.ts`/`hi.ts` (depends on T058, T059)
- [X] T061 [US2] Admin members component tests `apps/admin/src/pages/members/members.test.tsx`: directory render, role change success, `LAST_OWNER` conflict surfaced, permission-denied state (MSW typed handlers) (depends on T060)

**Checkpoint**: US1 + US2 — separation of duties enforced and provable by the matrix suite.

---

## Phase 5: User Story 3 — Client joins a meeting from a link with no account (Priority: P1)

**Goal**: Guest enters a display name only (no account/password/email) against a valid join
authorization; attributable meeting-scoped guest identity; reconnects resolve to the same
identity; expired/revoked authorizations refused with no identity created.

**Independent Test** (spec): issue a guest join authorization for a placeholder meeting,
complete identification without an account, verify an attributable guest record in logs.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T062 [P] [US3] Integration test `apps/api/test/us3-guest-join.spec.ts` — **US3-AS1**: identify requires only `displayName` (no email/phone/credential fields exist — FR-039); **US3-AS2**: identity row created with claimed name, authorization id, org+meeting scope, timestamps + `guest.identified` audit; **US3-AS3**: `POST /guest/resume` within the window returns the SAME guest id + `guest.rejoined` (no duplicates — FR-036); **US3-AS4**: expired → 403 `GUEST_AUTHORIZATION_EXPIRED`, revoked → 403 `GUEST_AUTHORIZATION_REVOKED`, NO identity row created, `guest.entry_refused` audited (FR-037); **US3-AS5**: `kind:"guest"` on every guest payload in `GET /orgs/:orgId/guest-identities` (FR-038); display-name collisions stay distinct identities; lost guest token → new identity; no cross-meeting correlation key anywhere (C3); Host sees only own-`meetingRef` guests, Admin/Owner/Auditor org-wide

### Backend implementation for User Story 3

- [X] T063 [US3] Create GuestsModule org-scoped endpoints in `apps/api/src/guests/guests.module.ts`, `guest-authorizations.controller.ts`, `guests.service.ts`, `dto/`: `POST /orgs/:orgId/guest-authorizations` (`guest_authorization:create` — Owner/Admin/Host; returns row + signed `guest_join` JWT with `jti` = authorization id; audits `guest.authorization_created`), `DELETE /orgs/:orgId/guest-authorizations/:id` (`guest_authorization:revoke`; audits `guest.authorization_revoked`), `GET /orgs/:orgId/guest-identities` (`guest_identity:read`; Host filtered to own `meetingRef`s; `kind:"guest"` field) per contracts/guests.md
- [X] T064 [US3] Public guest endpoints in `apps/api/src/guests/guest.controller.ts`: `POST /guest/identify` (validates join token AND re-checks the DB row's `expiresAt`/`revokedAt` — FR-037; creates `GuestIdentity`; returns `guest_session` JWT bound to `guestIdentityId`, exp = authorization expiry), `POST /guest/resume` (same identity, `lastSeenAt` updated, token re-issued); audit `guest.identified`/`guest.rejoined`/`guest.entry_refused` (depends on T063)

### API client regeneration (after US3 backend)

- [X] T065 [US3] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T063, T064)

### Frontend for User Story 3 (after T065)

- [X] T066 [P] [US3] Web guest join page `apps/web/src/pages/join/index.tsx` (route `/join/:joinToken`) + `apps/web/src/hooks/use-guest.ts`: display-name-only form, guest token kept in sessionStorage for resume, typed expired/revoked refusal states with clear explanations; WCAG 2.2 AA (labels, focus, error announcements), en + hi (Article III — zero account-creation steps)
- [X] T067 [US3] Wire `/join/:joinToken` route in `apps/web/src/app.tsx` + US3 keys in `apps/web/src/locales/en.ts`/`hi.ts` (depends on T066)
- [X] T068 [US3] Web join page tests `apps/web/src/pages/join/join.test.tsx`: happy path (name → identified), resume reuses identity, expired/revoked states rendered, accessibility assertions (labelled input, keyboard submit) via MSW typed handlers (depends on T067)

**Checkpoint**: All P1 stories done — org + RBAC + guest identity independently verified.

---

## Phase 6: User Story 4 — MFA required for privileged roles (Priority: P2) ⚠ CRITICAL PATH

**Goal**: TOTP enrollment (otpauth URI + confirm), 10 single-use recovery codes shown exactly
once, second factor at every enrolled sign-in, MFA gate on all privileged actions, recovery
regeneration, Owner/Admin-initiated MFA reset.

**Independent Test** (spec): Owner/Admin without MFA blocked from privileged actions until
enrollment; after enrolling, actions succeed and recovery codes work (once each).

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T069 [P] [US4] Integration test `apps/api/test/us4-mfa-enrollment.spec.ts` — **US4-AS1**: un-enrolled Owner/Admin attempting EVERY privileged action (invite, role change, revoke, org settings, domains, MFA reset) → 403 `MFA_ENROLLMENT_REQUIRED` + audit (SC-006 gate half); **US4-AS2**: provision returns secret/otpauth URI once → confirm with valid TOTP → ENABLED, exactly 10 recovery codes returned once and stored hashed, `mfa.enrollment_started`/`mfa.enrolled` audited; confirm with wrong code → 401, stays PENDING; re-provision while ENABLED → 409 `MFA_ALREADY_ENROLLED`; non-privileged roles may enroll voluntarily with identical behavior (FR-031)
- [X] T070 [P] [US4] Integration test `apps/api/test/us4-mfa-challenge.spec.ts` — **US4-AS3**: enrolled sign-in → `status:"mfa_required"` + 5-min challenge token, valid TOTP completes to TokenPair (SC-006 sign-in half); **US4-AS4**: unused recovery code completes sign-in, is consumed permanently (second use → 401 `INVALID_MFA_CODE`), `mfa.recovery_code_used` audited; clock drift: codes within ±1 time-step accepted, outside rejected (spec edge case); MFA failures count toward the 5-attempt lockout → 429 (research assumption 4); expired challenge token → 401 `INVALID_TOKEN`
- [X] T071 [P] [US4] Integration test `apps/api/test/us4-mfa-recovery-reset.spec.ts` — **US4-AS5**: authenticated regeneration issues 10 new codes and invalidates ALL priors, `mfa.recovery_codes_regenerated` audited; **US4-AS6**: Owner resets any member's MFA, Admin only non-privileged members' (Admin targeting Owner/Admin → 403); reset removes factor + recovery codes, grants no access, target must re-enroll, `mfa.reset` audited with actor≠target (FR-032); `DELETE /me/mfa` voluntary disable works for optional roles but → 409 `MFA_REQUIRED_FOR_ROLE` for Owner/Admin

### Backend implementation for User Story 4

- [X] T072 [US4] Create MfaModule enrollment in `apps/api/src/mfa/mfa.module.ts`, `mfa.controller.ts`, `mfa.service.ts`, `secret-cipher.ts`, `dto/`: `POST /me/mfa/enrollment` (otpauth TOTP secret, 6 digits/30 s/SHA-1, AES-256-GCM-encrypted at rest with `MFA_ENC_KEY`, state → PENDING, secret + otpauth URI returned exactly once), `POST /me/mfa/enrollment/confirm` (±1-step validation → ENABLED) per contracts/account.md (research R4)
- [X] T073 [US4] Recovery codes in `apps/api/src/mfa/recovery-codes.service.ts` + controller routes: generate 10 Crockford-base32 codes at confirm (SHA-256 hashed rows, raw returned once), `POST /me/mfa/recovery-codes/regenerate` (TOTP re-auth; delete-all + insert-10 in one transaction), `DELETE /me/mfa` (voluntary disable, 409 `MFA_REQUIRED_FOR_ROLE` for Owner/Admin; purges secret + codes) (depends on T072)
- [X] T074 [US4] Sign-in challenge completion `POST /auth/mfa/challenge` in `apps/api/src/auth/auth.controller.ts` + `auth.service.ts`: accepts `mfaToken` + TOTP `code` OR `recoveryCode`; atomic recovery-code consumption; creates the session only here for enrolled accounts; lockout integration; audits `mfa.challenge_succeeded`/`mfa.challenge_failed`/`mfa.recovery_code_used` per contracts/auth.md (depends on T072, T073)
- [X] T075 [US4] Member MFA reset `POST /orgs/:orgId/members/:membershipId/mfa-reset` in `apps/api/src/memberships/memberships.controller.ts` + service: `member:mfa:reset` (privileged) — Owner any member, Admin non-privileged only; 409 `MFA_NOT_ENROLLED` when target has none; audits `mfa.reset` (depends on T072)

### API client regeneration (after US4 backend)

- [X] T076 [US4] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T072–T075)

### Frontend for User Story 4 (after T076)

- [X] T077 [P] [US4] Web account MFA page `apps/web/src/pages/account/mfa.tsx`: enrollment (otpauth URI + manual secret shown once, confirm code), recovery codes displayed exactly once with copy/download prompt, regenerate flow, voluntary disable with `MFA_REQUIRED_FOR_ROLE` state
- [X] T078 [P] [US4] MFA challenge step: `apps/web/src/pages/auth/mfa-challenge.tsx` (TOTP or recovery-code entry completing sign-in) and the equivalent challenge handling in `apps/admin/src/pages/auth/signin.tsx`
- [X] T079 [US4] Wire routes (`/auth/mfa-challenge`, `/account/mfa`) in `apps/web/src/app.tsx`, add member MFA-reset action to `apps/admin/src/pages/members/member-detail.tsx`, and add US4 i18n keys to both apps' `locales/en.ts`/`hi.ts` (depends on T077, T078)
- [X] T080 [US4] Frontend MFA tests: `apps/web/src/pages/account/mfa.test.tsx` (enroll → codes shown once), `apps/web/src/pages/auth/mfa-challenge.test.tsx` (TOTP + recovery paths, invalid-code state), and MFA-reset action assertions in `apps/admin/src/pages/members/members.test.tsx` (MSW typed handlers) (depends on T079)

**Checkpoint**: Privileged actions provably MFA-gated end to end (SC-006).

---

## Phase 7: User Story 5 — Domain-restricted invites and joins (Priority: P2) ⚠ CRITICAL PATH

**Goal**: Owners/Admins configure allowed email domains; out-of-domain member invitations
rejected at creation AND re-validated at acceptance; case-insensitive exact-label matching;
changes audited; guests unaffected.

**Independent Test** (spec): configure allowed domains on one org, attempt in-domain and
out-of-domain invitations and acceptances.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T081 [P] [US5] Integration test `apps/api/test/us5-domain-restrictions.spec.ts` — **US5-AS1**: invite `someone@gmail.test` with `firm.test` configured → 409 `ORG_DOMAIN_RESTRICTED`, nothing sent (DevMailbox empty), `invitation.rejected_domain` audited (SC-009); **US5-AS2**: in-domain invite proceeds 201; **US5-AS3**: pre-restriction pending invite to a now-out-of-domain address → acceptance refused 409 + audited (FR-022 re-validation); **US5-AS4**: `Jane@Firm.TEST` matches case-insensitively, `mail.firm.test` does NOT match unless listed (FR-025); **US5-AS5**: add/remove audited with actor + old/new value lists (FR-026); **US5-AS6**: guest identify on a domain-restricted org still succeeds — restriction is member-only (C5); duplicate domain add → 409; zero domains = unrestricted

### Backend implementation for User Story 5

- [X] T082 [US5] Domain endpoints + `DomainRestrictionService` in `apps/api/src/organizations/domains.controller.ts` and `apps/api/src/organizations/domain-restriction.service.ts`: `GET /orgs/:orgId/domains` (`org:settings:read`), `POST /orgs/:orgId/domains` (`org:domains:manage`, privileged; lowercased exact label validation), `DELETE /orgs/:orgId/domains/:domain`; `isEmailAllowed(orgId, email)` helper (zero rows = unrestricted, case-insensitive exact match); audits `org.domain_added`/`org.domain_removed` with old/new lists per contracts/organizations.md
- [X] T083 [US5] Enforce the restriction at both gates: invitation creation in `apps/api/src/invitations/invitations.service.ts` (409 `ORG_DOMAIN_RESTRICTED` + `invitation.rejected_domain` audit — FR-024/FR-026) and acceptance re-validation in `apps/api/src/invitations/invitation-acceptance.controller.ts` transaction (US5-AS3 path) (depends on T082)

### API client regeneration (after US5 backend)

- [X] T084 [US5] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T082, T083)

### Frontend for User Story 5 (after T084)

- [X] T085 [P] [US5] Admin org settings page `apps/admin/src/pages/settings/index.tsx`: org profile (name, `invitationValidityDays` 1–30), allowed-domain list add/remove with exact-label hint (subdomains separate), typed 403/409 states; wire route in `apps/admin/src/app.tsx` + US5 keys in `apps/admin/src/locales/en.ts`/`hi.ts`
- [X] T086 [US5] Admin settings tests `apps/admin/src/pages/settings/settings.test.tsx`: domain add/remove, duplicate conflict, validity-days validation, restricted-invite error surfaced on the invitations page (MSW typed handlers) (depends on T085)

**Checkpoint**: Domain-restricted orgs reject 100% of out-of-domain invites/acceptances.

---

## Phase 8: User Story 6 — Password policy, sign-in protection & self-service recovery (Priority: P2)

**Goal**: Policy enforced at every password-set point; 5-failure/15-minute lockout with
notification; single-use 60-minute email reset; resets/changes end other sessions and never
bypass MFA.

**Independent Test** (spec): create an account; exercise password rules, failed-sign-in
lockout, and the full reset flow.

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T087 [P] [US6] Integration test `apps/api/test/us6-password-policy-lockout.spec.ts` — **US6-AS1**: 11-char → 400 `too_short`, 129-char → 400 `too_long`, breached-list password → 400 `compromised`, 12-char non-breached accepted, identical behavior at signup/change/reset (FR-002); **US6-AS2**: 5 consecutive failures → 429 `ACCOUNT_LOCKED` + `Retry-After` ≈ 900 s, lockout audited (`account.locked_out`) + notification in DevMailbox, success resets the counter, attempts during lock refused (FR-003)
- [X] T088 [P] [US6] Integration test `apps/api/test/us6-password-reset.spec.ts` — **US6-AS3**: forgot → 202 always (no enumeration), single-use 60-min link in DevMailbox, reset sets a compliant password, `account.password_reset_requested`/`account.password_reset_completed` audited; **US6-AS4**: second use → 409 `TOKEN_ALREADY_USED`, expired → 409 `TOKEN_EXPIRED`; **US6-AS5**: reset AND `POST /me/password` change revoke all other sessions (old token → 401) + holder notified; **US6-AS6**: MFA-enrolled account still gets `mfa_required` at next sign-in after reset (FR-004 — never bypasses MFA); forced reset by Owner/Admin dispatches email + revokes target sessions + `member.password_reset_forced` audited

### Backend implementation for User Story 6

- [X] T089 [US6] Forgot/reset endpoints in `apps/api/src/auth/auth.controller.ts` + `auth.service.ts`: `POST /auth/password/forgot` (202 always; 60-min single-use `PASSWORD_RESET` VerificationToken, SHA-256 at rest, supersedes prior unused), `POST /auth/password/reset` (policy check, bulk session revocation, MFA untouched, security notice email) per contracts/auth.md
- [X] T090 [US6] Self-service credentials + sessions in `apps/api/src/accounts/accounts.controller.ts` + `accounts.service.ts`: `POST /me/password` (current-password check, other sessions revoked, notify), `GET /me/sessions` (no token material — FR-043), `DELETE /me/sessions/:sessionId` (404 `SESSION_NOT_FOUND` incl. foreign sessions), `DELETE /me/sessions` (revoke all others) per contracts/account.md (FR-005)
- [X] T091 [US6] Forced password reset `POST /orgs/:orgId/members/:membershipId/password-reset` in `apps/api/src/memberships/memberships.controller.ts` + service: `member:password:force-reset` (privileged; Owner any / Admin non-privileged) → 202, reset email dispatched, target sessions revoked, audited (depends on T089, requires US2 memberships module)

### API client regeneration (after US6 backend)

- [X] T092 [US6] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T089–T091)

### Frontend for User Story 6 (after T092)

- [X] T093 [P] [US6] Web forgot/reset pages `apps/web/src/pages/auth/forgot-password.tsx` (always-success messaging) and `apps/web/src/pages/auth/reset-password.tsx` (policy-validated new password, used/expired token states)
- [X] T094 [P] [US6] Web account security pages `apps/web/src/pages/account/password.tsx` (change w/ current password) and `apps/web/src/pages/account/sessions.tsx` (list with current-session marker, revoke one/all-others)
- [X] T095 [US6] Wire routes in `apps/web/src/app.tsx`, add forced-reset action to `apps/admin/src/pages/members/member-detail.tsx`, and add US6 keys to both apps' `locales/en.ts`/`hi.ts` (depends on T093, T094)
- [X] T096 [US6] Web tests `apps/web/src/pages/auth/reset-password.test.tsx` (happy/used/expired) and `apps/web/src/pages/account/sessions.test.tsx` (list + revoke) via MSW typed handlers (depends on T095)

**Checkpoint**: Account security self-service complete (SC-008 path exists end to end).

---

## Phase 9: User Story 7 — Audit-ready membership lifecycle (Priority: P3)

**Goal**: Admins/Auditors review the complete access lifecycle — invitations with status
history, role changes with old/new, revocations, MFA/lockout/reset events — filterable per
member; Auditors structurally cannot write.

**Independent Test** (spec): scripted sequence of invites, role changes, revocations; the
review surface lists every event with correct fields; Auditors read but cannot modify.

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T097 [P] [US7] Integration test `apps/api/test/us7-access-history.spec.ts` — **US7-AS1**: after a scripted invite lifecycle, events show inviter/invitee email/role/createdAt and each status change (pending→accepted/expired/revoked/superseded) with timestamps; **US7-AS2**: role-change entry has actor, target member, old role, new role, timestamp; **US7-AS3**: revocation entry shows actor/target/timestamp/role-held, and the revoked member's next request is 401; **US7-AS4**: no POST/PATCH/DELETE route exists under `/orgs/:orgId/audit/**` (404), Auditor GET succeeds, Host/Assistant/Participant GET → 403 + audited; **US7-AS5**: org B's events unreachable from org A incl. `targetAccountId`/email-based filters (with T052); `targetAccountId` filter returns one member's full history newest-first (SC-010 read half); guest actors render with `kind:"guest"`, erased accounts as pseudonymous "Erased user"; FR-043 scan — no payload contains password/token/secret/recovery-code/session-id material (SC-007)

### Backend implementation for User Story 7

- [X] T098 [US7] Audit read API in `apps/api/src/audit/audit-events.controller.ts` (+ query DTOs in `apps/api/src/audit/dto/`): `GET /orgs/:orgId/audit/identity-events` (`audit:read` — Owner/Admin/Auditor; filters `action` (repeatable), `actorAccountId`, `targetType`/`targetId`, `targetAccountId` convenience filter, `from`/`to`; cursor pagination newest-first) and `GET /orgs/:orgId/audit/identity-events/:eventId`; actor/target enrichment (display names, guest `kind:"guest"`, erased → pseudonymous reference) per contracts/audit-events.md; read goes through the tenant-scoped client; NO write routes exist (structural read-onlyness)

### API client regeneration (after US7 backend)

- [X] T099 [US7] Regenerate `@repo/api-client` and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (depends on T098)

### Frontend for User Story 7 (after T099)

- [X] T100 [P] [US7] Admin audit events page `apps/admin/src/pages/audit/index.tsx`: filterable event list (action, actor, target, date range), old/new value rendering, guest/member/erased actor badges, cursor pagination
- [X] T101 [P] [US7] Admin per-member access history `apps/admin/src/pages/members/access-history.tsx`: `targetAccountId`-filtered timeline (invite → role changes → revocation) linked from member detail — the SC-010 two-minute lookup surface
- [X] T102 [US7] Wire audit routes in `apps/admin/src/app.tsx`, add US7 keys to `apps/admin/src/locales/en.ts`/`hi.ts`, and add tests `apps/admin/src/pages/audit/audit.test.tsx` (filters, guest/erased rendering; Auditor sees no mutating controls anywhere) (depends on T100, T101)

**Checkpoint**: All seven user stories independently functional.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: Privacy rights endpoints (FR-041–FR-043 are cross-cutting, not story-bound),
remaining sweepers, catalog/i18n/a11y completeness, final gates.

- [X] T103 Privacy/data-principal endpoints in `apps/api/src/accounts/accounts.controller.ts` + `accounts.service.ts` per contracts/account.md: `PATCH /me` (correction, audited old/new), `POST /me/email-change` + `POST /me/email-change/confirm` (verified change; pending invitations stay bound to the original address — spec edge case), `GET /me/terms` + `POST /me/terms/accept` (versioned re-collection, Article VIII), `GET /me/export` (profile/membership/invitations/terms/sessions metadata, zero secrets), `POST /me/erasure` (password-confirmed; anonymizes profile, scrubs credentials/MFA, revokes sessions, retains audit rows under pseudonymous reference — C7; 409 `LAST_OWNER` for a sole Owner) (FR-041, FR-042, FR-043)
- [X] T104 Privacy integration tests `apps/api/test/privacy-rights.spec.ts`: export contains no credential/secret/token fields; erasure anonymizes email/displayName, frees the address, keeps audit entries resolving to "Erased user"; sole-Owner erasure → 409; email change requires verification of the NEW address and is audited; terms re-acceptance appends (never updates) (depends on T103)
- [X] T105 [P] Session + stale-enrollment sweeper `apps/api/src/auth/session.sweeper.ts`: same `FOR UPDATE SKIP LOCKED` idempotent cron pattern marking expired sessions revoked (`expired`) and clearing stale PENDING MFA enrollments, with the same structured per-run heartbeat log as T037 (research R12, Article X health-monitored); register in `apps/api/src/auth/auth.module.ts`
- [X] T106 Audit catalog completeness test `apps/api/test/audit-catalog.spec.ts`: every action string in data-model.md's FR-040 event catalog is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/identity-access-events.ts`), guaranteeing SC-007 has no silent gaps (depends on T103, T105)
- [X] T107 Final client regeneration + drift check: `pnpm --filter @repo/api-client generate`; commit final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on T103)
- [X] T108 Web account profile + privacy pages `apps/web/src/pages/account/profile.tsx` (display-name correction) and `apps/web/src/pages/account/privacy.tsx` (terms history/re-accept, export download, erasure with password confirm + LAST_OWNER state); wire routes in `apps/web/src/app.tsx` + keys in `apps/web/src/locales/en.ts`/`hi.ts`; tests in `apps/web/src/pages/account/privacy.test.tsx` (depends on T107)
- [X] T109 [P] i18n completeness pass: every new screen string resolved from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; constitution cross-cutting); participant-facing role labels default to the tele-therapy vertical's vocabulary (e.g., "Practitioner" for HOST) per Article II + the MVP-vertical standing decision — the six underlying roles stay invariant (spec Assumptions)
- [X] T110 [P] WCAG 2.2 AA review + fixes on participant-facing surfaces — `apps/web/src/pages/join/index.tsx`, `apps/web/src/pages/auth/*.tsx`, `apps/web/src/pages/invite/accept.tsx`: labels, focus management, error announcements, contrast, keyboard-only completion (constitution cross-cutting acceptance criterion)
- [ ] T111 [P] Execute the full `specs/001-identity-orgs-access/quickstart.md` walkthrough against the dev stack (US1–US7 curl flows + DevMailbox) and check off its Expected-outcomes checklist; SC-001/SC-002/SC-005 journey timings observed manually here (not CI-automatable)
- [X] T112 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories** (auth + RBAC
  guards first, per the feature's tasks note). Internal order: T004 → T005 → (T006, T007 →
  T008) ; T009/T010/T011 → T012 → (T013, T014) ; T015–T023 layered as annotated → T024 →
  T025 → T026 → T027 → T028 → (T029, T030).
- **US1 (Phase 3)**: after Foundational. First story — creates orgs/invitations everything
  else exercises.
- **US2 (Phase 4)**: after US1 (matrix/isolation suites need multi-role orgs built via
  US1 invitations; memberships module extends US1 data).
- **US3 (Phase 5)**: after US1 (needs an org + Host members for issuance permissions).
  Independent of US2/US4–US7 — may run in parallel with Phase 4 onward.
- **US4 (Phase 6)**: after US1 (privileged surfaces to gate exist); the gate mechanism
  itself shipped in Foundational (T026). May run in parallel with US3/US5.
- **US5 (Phase 7)**: after US1 (invitation create/accept paths are the enforcement points).
- **US6 (Phase 8)**: after Foundational; T091 (forced reset) additionally requires US2's
  memberships module (T054–T056).
- **US7 (Phase 9)**: after US1 (org-scoped events exist); the history is richest after
  US2–US6, so it is sequenced last among stories.
- **Polish (Phase 10)**: after all desired stories; T112 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client`
regeneration → frontend pages ([P]) → route/i18n wiring → frontend tests. Backend always
precedes client regeneration; client regeneration always precedes frontend (binding rule).

### Critical path (feature's tasks note)

T004–T030 (auth + guards) → T050/T052 (matrix + isolation suites), Phase 6 (MFA), Phase 7
(domain restrictions). These carry required tests and must never be deferred.

---

## Parallel Examples

```text
# Phase 2, after T005 + T012 land — four independent foundational tracks:
Track A: T007 → T008            (tenant client, packages/database)
Track B: T013, T014             (shared package tests)
Track C: T015, T016, T017, T019 (api config/common/email — different files)
Track D: T021, T022             (password + lockout services)

# Phase 3 (US1): all three API test suites in parallel, before any implementation:
T031 us1-org-creation.spec.ts | T032 us1-invitation-lifecycle.spec.ts | T033 us1-invitation-acceptance.spec.ts

# Phase 4 (US2): all four suites in parallel:
T050 rbac-matrix | T051 auditor-write-attempts | T052 tenant-isolation | T053 role-change-revocation

# After T038 (client regen), US1 frontend pages in parallel:
T040 signup.tsx | T041 verify-email+signin.tsx | T042 org/create.tsx | T043 invite/accept.tsx

# Story-level parallelism after US1 completes (if capacity allows):
Developer A: Phase 4 (US2) | Developer B: Phase 5 (US3) | Developer C: Phase 6 (US4)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): schema, shared matrix, ports, auth core, default-deny
   guard chain — nothing downstream works without it, and it is the highest-coverage code.
2. **MVP increment = US1** (Phase 3): a working multi-role organization via invitations —
   the entry point for every customer. Stop, run T031–T033 + quickstart US1 flow, validate.
3. **Compliance core = US2** (Phase 4): the matrix and isolation suites convert the
   constitution's separation-of-duties promise into executable proof (SC-003/SC-004).
4. **Complete P1 with US3** (Phase 5), then the P2 security stories US4 → US5 → US6
   (MFA and domain restrictions are critical-path), then the US7 consumption surface, then
   Polish. Each checkpoint is independently deliverable; the audit trail accumulates
   evidence from Phase 3 onward because the recorder shipped in Foundational.
5. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T112 is the final full-gate run.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (signup → org → Owner + audit) | T031 |
| US1-AS2 (invite created pending + email) | T032 |
| US1-AS3 (accept → exact granted role) | T033 |
| US1-AS4 (revoke pending invite) | T032 |
| US1-AS5 (expired invite refused + status + recorded) | T032 (rest), T033 (use-time) |
| US1-AS6 (single-active-org refusal, no partial membership) | T033 |
| US2-AS1 (out-of-role denied + recorded) | T050 |
| US2-AS2 (Auditor write-blocked everywhere) | T051 |
| US2-AS3 (Host sees only own items) | T050 (001-reachable cells), T062 (guest scoping); full meeting surface = feature 002 |
| US2-AS4 (Admin org-wide visibility) | T050 |
| US2-AS5 (default-deny on uncovered situations) | T030, T050 |
| US2-AS6 (role change immediate + audited old/new) | T053 |
| US3-AS1..AS4 (guest identify/resume/refusal) | T062 |
| US3-AS5 (guest distinguished in logs) | T062, T097 |
| US4-AS1 (privileged blocked until enrollment) | T069 |
| US4-AS2 (enroll + codes shown once) | T069 |
| US4-AS3 (second factor at sign-in) | T070 |
| US4-AS4 (recovery code single-use) | T070 |
| US4-AS5 (regeneration invalidates priors) | T071 |
| US4-AS6 (MFA reset by Owner/Admin) | T071 |
| US5-AS1..AS6 (domain restriction matrix) | T081 |
| US6-AS1 (policy with specific reasons) | T087 |
| US6-AS2 (lockout 5×/15 min + notify) | T087 |
| US6-AS3..AS6 (reset flow, single-use, sessions ended, MFA kept) | T088 |
| US7-AS1..AS3 (lifecycle/role-change/revocation history fields) | T097 |
| US7-AS4 (no auditor write capability) | T051, T097 |
| US7-AS5 (cross-org records never visible) | T052, T097 |
| SC-003 exhaustive matrix | T050 |
| SC-004 isolation suite | T052 |
| SC-006 MFA gate + sign-in factor | T069, T070 |
| SC-007 audit completeness | T097, T106 |
| SC-009 domain rejection | T081 |
| SC-010 auditor zero-writes + 2-min history | T051, T097, T101 |
| SC-001/SC-002/SC-005/SC-008 (journey timings) | T111 (manual quickstart validation — timing criteria not CI-automatable) |
| Edge: last-Owner protection | T053, T104 (erasure) |
| Edge: supersede on re-invite | T032 |
| Edge: inviter privilege loss keeps invites valid | T032 |
| Edge: concurrent role changes (both audited) | T053 |
| Edge: TOTP clock drift ±1 step | T070 |
| Edge: email change binding + verification | T104 |
| Edge: revoked member's active session terminated | T053 |
| Edge: erasure vs. audit evidence (pseudonymous) | T104, T097 |
| Edge: guest display-name collisions distinct | T062 |
| FR-043 (no secrets in any log/export/display) | T097, T104, plus redaction config in T028 |

---

## Clarifications & recorded decisions (autonomous mode)

1. **Tests are mandatory, not optional**: the tasks template marks tests optional; Constitution
   Article XV + the orchestrator's instruction ("explicit test tasks for every acceptance
   criterion") override it. Every acceptance scenario maps to a named test task (table above).
2. **Auth core + guard chain placed in Foundational** (not inside a story): the feature's
   tasks note says "Auth + RBAC guards block everything downstream — sequence first." Their
   acceptance behavior is still test-covered (T029/T030 + story suites).
3. **Per-story client regeneration**: the backend → `@repo/api-client` regeneration → frontend
   rule is enforced *inside each story phase* (T038/T057/T065/T076/T084/T092/T099/T107) so each
   story stays an independently deliverable increment without hand-written API types.
4. **Story mapping of shared endpoints**: member directory/role-change/revocation → US2;
   member MFA reset → US4; forced password reset → US6 (depends on US2's module — recorded in
   Dependencies); `/me` privacy rights (PATCH, email change, terms, export, erasure) → Polish,
   since FR-041–FR-043 are cross-cutting rather than story-bound.
5. **Admin sign-in surface added** (T046, T078): plan.md's screen list implies but does not
   enumerate auth screens for `apps/admin`; a minimal sign-in + MFA challenge is required for
   the admin app to function and is recorded here as a design completion, not new scope.
6. **Guest erasure HTTP surface deferred**: contracts/ define no guest-erasure endpoint; the
   data model supports it (`GuestIdentity.erasedAt`, `guest.erased` event) and FR-042 routes
   guest rights through the organization. The org-facing surface lands with feature 014
   (admin console) — recorded deferral, no in-scope work skipped (account-holder erasure IS
   implemented, T103).
7. **US2-AS3 scope**: "own meetings and client interactions" cannot fully surface before
   feature 002 (meetings don't exist — spec Assumptions). 001 enforces the Host own-scope
   rule on its reachable surfaces (guest authorizations/identities by `meetingRef`) and the
   matrix cells; 002 extends the same query-level scoping to meetings.
8. **Standing decisions recorded in tasks**: argon2id pure-JS via `@noble/hashes` (scrypt
   fallback documented — R5); TOTP via `otpauth` with hashed recovery codes (R4); jose JWTs,
   short-lived access + rotating refresh (R7); signed scoped expiring guest join tokens (R3);
   single active org per account (R2); Auditor read-only everywhere (FR-014); email/breach
   adapters in-process, no live external calls in dev/tests.
9. **Extension hooks + agent-context update skipped intentionally**: `.specify/extensions.yml`
   hooks and CLAUDE.md updates are orchestrator-owned for this run (per run instructions);
   nothing was dispatched.
10. **Journey-time success criteria** (SC-001/002/005/008) are validated manually via the
    quickstart walkthrough (T111) — wall-clock journey timings are not meaningfully
    CI-automatable; all behavioral criteria have automated suites.
11. **MFA gate vs. story order** (analyze finding): FR-028 is enforced from Foundational
    (T026) but enrollment endpoints land in US4 (T072–T074). Story suites needing privileged
    actors before Phase 6 (US1/US2/US5/US7) seed `mfaState=ENABLED` directly at the database
    layer in test setup; the un-enrolled blocked path is proven by T030/T050/T069 and the
    enrollment flow by T069/T070. This keeps earlier phases independently testable without
    weakening FR-028 (also noted in the Phase 3 preamble; spec US1 Independent Test updated
    to name MFA enrollment as the prerequisite for inviting).
12. **Article X health monitoring** (analyze finding): both sweepers (T037, T105) emit a
    structured per-run heartbeat log (name, timestamp, rows affected) so a missed tick is
    detectable per Article X; fuller scheduler health surfacing arrives with the platform
    admin console (feature 014).

### Backend implementation stage — additional recorded decisions (autonomous)

13. **Dev/emit runner switched from `tsx` to `@swc-node/register`** (`apps/api`
    `start:dev` + `openapi:emit`): tsx/esbuild emits no decorator metadata, so
    Nest DI cannot resolve constructor dependencies once real providers exist
    (the documented repo gotcha). The SWC loader honors
    `emitDecoratorMetadata` from tsconfig; tests (unplugin-swc) and the tsc
    build were already metadata-correct.
14. **Per-story client regenerations consolidated**: this stage implemented all
    backend stories in one pass with no frontend work interleaved, so
    T038/T057/T065/T076/T084/T092/T099 are satisfied by the final regeneration
    (T107) — `apps/api/openapi.json` (45 paths) + regenerated, committed-ready
    `packages/api-client/src/schema.ts`. The binding backend → regen → frontend
    order is preserved for the upcoming frontend stage.
15. **Catalog extension `account.profile_corrected`**: FR-042 requires profile
    correction to be audited with old/new values but the FR-040 enumeration had
    no action for it; added additively to the shared catalog + typed
    constructor (PATCH /me emits it).
16. **AuditPort placement**: the shared `AuditPort` interface + the FR-040
    action catalog live in `packages/shared/src/audit.ts` (per the feature
    note, so later features wire the same port); the 001 implementation is the
    Postgres-backed `AuditRecorder` in `apps/api/src/audit/` per tasks
    T018/T098 (a pino-only adapter could not serve US7's read API). Feature 009
    replaces storage without changing the port.
17. **Auditor self-exit**: `POST /orgs/:orgId/members/me/leave` is treated as
    own-membership self-service (like /me/**) rather than an org write —
    without it an Auditor could never leave an org (C2 requires leaving before
    accepting another invite). The auditor write-attempt suite (T051) covers
    every org-data mutation route; FR-014 zero-mutating-permission proof is in
    T013/T050/T051.
18. **argon2id cost is env-tunable** (`ARGON2_M_KIB/T/P`, defaults = OWASP
    19456/2/1); the test environment lowers it (64 KiB/1/1) for suite speed —
    parameters are PHC-encoded per hash so verification is self-describing.
19. **Refresh-token shape `<sessionId>.<256-bit random>`** (hash-at-rest
    unchanged): reuse of a rotated token must revoke its session (R7), which
    requires attributing a presented-but-stale token to its session without
    storing token history.
20. **Quickstart walkthrough (T111) and final full-gate run (T112) left to the
    orchestrator's later stages** — frontend tasks are not part of this
    backend stage. All four root gates (`pnpm -r typecheck && lint && test &&
    build`) were run and are green at the end of this stage regardless.

### Frontend implementation stage — verification finding (autonomous)

21. **Prior interrupted run had already completed the frontend; this stage
    verified and ratified it.** A previous (interrupted) implementation run
    landed the entire web + admin frontend in the committed tree
    (commit `098d602`) but did not update the `[ ]` task marks. Rather than
    re-implement, this stage spot-checked the actual files for substance (not
    stubs) and ran every gate. Findings: all frontend deliverable files exist
    (T039–T049, T058–T061, T066–T068, T077–T080, T085–T086, T093–T096,
    T100–T102, T108); pages consume `@repo/api-client` exclusively (Article XIX),
    use TanStack Query v5 + RHF/Zod, route all strings through react-i18next,
    and handle 403/PERMISSION_DENIED/MFA_ENROLLMENT_REQUIRED + 409 states typed;
    the single MSW layer is `openapi-msw`-typed from the generated schema
    (Article XX). The role editor honors the FR-017 matrix client-side via
    `roleHasPermission` from `@repo/shared` (Admin cannot touch Owner/Admin).
    Tests pass: web 37 (9 files), admin 25 (5 files). These marks were flipped
    to `[X]` on verified evidence, not assumption.
22. **i18n completeness (T109) proven mechanically**: en/hi key sets are
    identical in both apps (web 190 keys each, admin 163 each — zero missing,
    zero extra), `hi` carries real Devanagari translations (not English
    copies), and no hardcoded user-facing literals exist in JSX text or
    `aria-label`/`placeholder`/`title`/`alt` attributes (grep-clean).
23. **WCAG 2.2 AA (T110) confirmed**: every form page pairs `<label htmlFor>`
    with `aria-invalid` + `aria-describedby` error association; the shared
    `ApiErrorAlert`/`FieldError` components carry `role="alert"` and the
    success surfaces use `role="status"`, so error/success states are announced;
    forms are `noValidate` with keyboard-submittable buttons. Error messages are
    always code-keyed translations, never the raw server `message` (no leakage).
24. **API test-harness flakiness observed (non-blocking)**: on one of three
    `pnpm --filter @repo/api test` runs, a single Vitest worker fork exited
    unexpectedly ("Worker exited unexpectedly") with no test failure — the
    CPU-heavy MFA/argon2id suites under fork pressure on Windows. A verbose
    sequential re-run and the root `pnpm -r test` both passed 103/103. Recorded
    as harness flakiness, not a product defect; a follow-up to pin the API pool
    to a single fork (or raise per-fork memory) would remove the intermittency.
25. **T111 (quickstart walkthrough) remains the only open task** — it requires a
    running dev stack and human-observed SC-001/SC-002/SC-005 wall-clock
    journey timings (not CI-automatable), so it stays the orchestrator's manual
    stage per decision 20. Every behavioral acceptance criterion is covered by
    automated suites.
